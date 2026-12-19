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

/** One mounted dialog. Synchronous reads let a press see the change a field just committed on blur. */
export function session(initial: Draft) {
  const baseline = JSON.stringify(initial.set);
  const listeners = new Set<() => void>();
  let edits = history(initial);
  let typing: string | null = null;
  let closed = false;
  let busy = false;
  let failed = false;
  let pending: Promise<boolean> | undefined;
  const draft = () => edits.live ?? edits.now;
  function snapshot() {
    const { set } = draft();
    return {
      edits,
      busy,
      failed,
      dirty: !closed && (typing !== null || JSON.stringify(set) !== baseline),
      invalidNumber: typing !== null && parseNumber(typing) === undefined,
      checked: writeZoneSetFile(set, DEVICES),
    };
  }
  let current = snapshot();
  function publish() {
    current = snapshot();
    for (const listener of listeners) listener();
  }

  type Host = EditorHost & { discard: () => Promise<boolean> };

  type Request = "save" | "export" | "close";
  async function performRequest(action: Request, host: Host) {
    if (busy || closed) return false;
    const { checked, dirty } = current;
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
    change(next: Parameters<typeof step>[1], mode?: "preview") {
      if (busy || closed) return;
      failed = false;
      edits = step(edits, next, mode);
      publish();
    },
    typing(active: string | null) {
      // The discard question takes focus. A kit number field can revert invalid text on that blur.
      if ((busy && active !== null) || closed || typing === active) return;
      typing = active;
      publish();
    },
    run(action: Request, host: Host) {
      if (busy || closed) return Promise.resolve(false);
      pending = performRequest(action, host);
      return pending;
    },
    async flush() {
      await pending;
    },
  };
}
