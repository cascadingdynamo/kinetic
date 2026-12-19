import { DEVICES, writeZoneSetFile, type ZoneSet } from "@kinetic/project";
import { parseNumber } from "../../look/kit/NumberField.js";
import type { Draft } from "./draft.js";
import { history, step } from "./history.js";

export interface EditorHost {
  onSave: (set: ZoneSet) => Promise<boolean>;
  onExport: (set: ZoneSet) => Promise<void>;
  onClose: () => void;
}

export type EditorSession = ReturnType<typeof session>;
type Change = Exclude<Parameters<typeof step>[1], Draft> | ((current: Draft) => Draft);

/** One mounted dialog. Synchronous reads let a press see the change a field just committed on blur. */
export function session(initial: Draft) {
  const baseline = JSON.stringify(initial.set);
  const listeners = new Set<() => void>();
  let edits = history(initial);
  let typing: string | null = null;
  let closed = false;
  let busy = false;
  let failed = false;
  // A copy or an import can be saved without changing a field. A refused write still matters.
  let saveRefused = false;
  let pending: Promise<boolean> | undefined;
  let drag: { abort: (() => void) | undefined; dirty: boolean } | undefined;
  const draft = () => edits.live ?? edits.now;
  function snapshot() {
    const { set } = draft();
    return {
      edits,
      busy,
      failed,
      // A preview back at the original position still has a committed edit to protect.
      dirty:
        !closed &&
        (saveRefused ||
          typing !== null ||
          drag?.dirty === true ||
          JSON.stringify(set) !== baseline),
      invalidNumber: typing !== null && parseNumber(typing) === undefined,
      checked: writeZoneSetFile(set, DEVICES),
    };
  }
  let current = snapshot();
  function publish() {
    current = snapshot();
    for (const listener of listeners) listener();
  }

  function update(next: Parameters<typeof step>[1], mode?: "preview") {
    failed = false;
    edits = step(edits, next, mode);
    publish();
  }

  // Invalidate callbacks before giving up capture. Only a pointer release can keep a drag.
  function cancelDrag() {
    if (!drag) return;
    const { abort } = drag;
    drag = undefined;
    abort?.();
    if (edits.live) update("cancel");
  }

  type Host = EditorHost & { discard: () => Promise<boolean> };

  type Request = "save" | "export" | "close";
  async function performRequest(action: Request, host: Host) {
    if (busy || closed) return false;
    const { dirty } = current;
    cancelDrag();
    const { checked } = current;
    if (action !== "close" && (!checked.ok || typing !== null)) return false;
    busy = true;
    failed = false;
    publish();
    try {
      if (action === "close") {
        closed = !dirty || (await host.discard());
      } else if (checked.ok) {
        const { kineticSafeZones: _version, ...fields } = checked.file;
        const set = { id: draft().set.id, ...fields };
        if (action === "save") closed = await host.onSave(set);
        else await host.onExport(set);
      }
    } catch {
      // The host owns file-specific errors. A rejected request must also leave a visible draft.
      failed = true;
    } finally {
      if (action === "save") saveRefused = !closed;
      busy = false;
      publish();
    }
    if (closed) host.onClose();
    return closed;
  }

  return {
    draft,
    read: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    change(next: Change, mode?: "preview") {
      if (busy || closed) return;
      // Derive a competing edit only after dropping the preview. A newly drawn area has no target yet.
      const drawing = drag && draft().selected !== edits.now.selected;
      cancelDrag();
      if (drawing && typeof next === "function") return;
      update(typeof next === "function" ? next(draft()) : next, mode);
    },
    cancelDrag,
    get dragging() {
      return !!drag;
    },
    beginDrag(abort?: () => void) {
      if (busy || closed || drag) return;
      if (edits.live) update("commit");
      const owner = { abort, dirty: current.dirty };
      drag = owner;
      return (next: Draft | "commit" | "cancel") => {
        if (drag !== owner) return;
        if (typeof next === "string") drag = undefined;
        update(next, typeof next === "string" ? undefined : "preview");
      };
    },
    typing(active: string | null) {
      // The discard question takes focus. A kit number field can revert invalid text on that blur.
      if ((busy && active !== null) || closed || typing === active) return;
      if (active !== null) cancelDrag();
      typing = active;
      publish();
    },
    run(action: Request, host: Host) {
      if (busy || closed) return Promise.resolve(false);
      pending = performRequest(action, host);
      return pending;
    },
    async flush() {
      cancelDrag();
      await pending;
    },
  };
}
