import { type ZoneSet, zoneText } from "@kinetic/project";
import type { SafeZoneResult, SafeZoneSource } from "../../../shared/safe-zone-files.js";
import { t, type UiText, userText } from "../../../shared/strings/index.js";
import type { NoticeProps } from "../../look/kit/Notice.js";
import type { UnsavedSource } from "../../shell/unsaved-ending.js";
import { loadZoneLibrary, zoneSetFile, zoneSets } from "../library.js";
import { copyName } from "./draft.js";
import type { EditorHost } from "./session.js";

interface Choice {
  value: string;
  label: UiText<"label">;
  initial: ZoneSet | null;
  file?: string;
}

/** Snapshot the files, not the Preview's apps. Even a hidden viewer or a landscape set can
    be edited, and a later library read cannot silently redirect this choice to another file. */
export function editorChoices(): Choice[] {
  const blank = { value: "new", label: t("zoneEditor.new"), initial: null };
  const own: Choice[] = [];
  const copies: Choice[] = [];
  for (const set of zoneSets()) {
    const { id: value, name, viewer } = set;
    const file = zoneSetFile(value);
    if (file === undefined) {
      copies.push({ value, label: copyName(set), initial: set });
      continue;
    }
    const fields = { name, file: userText(zoneText(file)) };
    const label = viewer
      ? t("zoneEditor.fileViewer", { ...fields, viewer })
      : t("zoneEditor.file", fields);
    own.push({ value, label, initial: null, file });
  }
  return [blank, ...own, ...copies];
}

export type Opening = { initial: ZoneSet | null; source: SafeZoneSource | null };

export async function openChoice(
  choice: Choice | "import",
): Promise<SafeZoneResult<Opening> | null> {
  if (choice === "import") {
    const result = await window.kinetic.library.importSafeZoneSet();
    return result?.ok ? { ok: true, initial: result.set, source: null } : result;
  }
  if (choice.file === undefined) return { ok: true, initial: choice.initial, source: null };
  // Always open the file again. Only this result has a revision for a subsequent Save.
  const result = await window.kinetic.library.openSafeZoneSet(choice.file);
  return result.ok ? { ok: true, initial: result.set, source: result.source } : result;
}

export interface FileFeedback {
  message: NoticeProps;
  blocked?: UiText<"data">;
}

/** A confirmed publication with a cleanup warning differs from one main could not verify.
    In both cases another Save could create a second library file, so keep Export available. */
export function editorFiles(
  source: SafeZoneSource | null,
  say: (feedback: FileFeedback) => void,
): Pick<EditorHost, "onSave" | "onExport"> {
  let blocked: UiText<"data"> | undefined;
  function show(message: NoticeProps) {
    say(blocked ? { message, blocked } : { message });
  }
  function failure(result: Extract<SafeZoneResult, { ok: false }>, library: boolean) {
    const what = userText(zoneText(result.reason));
    if (library && result.publication) blocked = what;
    if (result.publication?.state === "saved") show({ tone: "warn", text: what });
    else show({ tone: "bad", text: { what } });
  }
  return {
    async onSave(set) {
      if (blocked) return false;
      let result: SafeZoneResult<{ file: string }>;
      try {
        result = await window.kinetic.library.saveSafeZoneSet(set, source);
      } catch {
        // The reply could have been lost after main wrote the new file.
        const what = t("zoneEditor.checkSave");
        blocked = userText(what);
        show({ tone: "bad", text: { what, fix: t("zoneEditor.recover") } });
        void loadZoneLibrary();
        return false;
      }
      if (result.ok || result.publication) void loadZoneLibrary();
      if (!result.ok) failure(result, true);
      return result.ok;
    },
    async onExport(set) {
      const result = await window.kinetic.library.exportSafeZoneSet(set);
      if (!result) return;
      if (result.ok) show({ tone: "info", text: t("zoneEditor.exported") });
      else failure(result, false);
    },
  };
}

/** A quit can be cancelled even after its discard question. Release just the hold for that
    attempt. The draft itself lives until its own Save or discard, or actual window teardown. */
export function editorHold(label: string, flush: () => Promise<void>) {
  const listeners = new Set<() => void>();
  let held = false;
  let accepted: symbol | undefined;
  function setHeld(next: boolean) {
    if (held === next) return;
    held = next;
    for (const listener of listeners) listener();
  }
  const source = {
    files: () => (held ? [label] : []),
    flush,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    discard() {
      if (!held) return () => {};
      const decision = Symbol();
      accepted = decision;
      setHeld(false);
      return () => {
        if (accepted !== decision) return;
        accepted = undefined;
        setHeld(true);
      };
    },
  } satisfies UnsavedSource;
  return {
    ...source,
    update({ busy, dirty }: { busy: boolean; dirty: boolean }) {
      // A new edit or write before main finishes quitting needs its own decision.
      accepted = undefined;
      setHeld(busy || dirty);
    },
  };
}
