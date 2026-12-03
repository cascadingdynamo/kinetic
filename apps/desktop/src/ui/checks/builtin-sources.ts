/**
 * The app's own check sources, registered through the extension API exactly as an outside
 * extension would: project checks (project.json, component builds, missing files, the preview
 * worker's findings) and clips that failed to draw, grouped under their clip id.
 */
import type { ClipError } from "@kinetic/engine";
import type { Problem } from "@kinetic/project";
import { NO_EDITOR } from "../../shared/messages.js";
import { ipcMessage } from "../../shared/project-error.js";
import { openSettings } from "../commands/overlays.js";
import type { ApiCheck, KineticApi, Unregister } from "../extension-api/index.js";
import { allProblems, useStore } from "../store.js";

export { ipcMessage };

/** Opens a project file at a line; a failure becomes a toast saying why. */
export async function openSource(file: string, line?: number): Promise<void> {
  try {
    await window.kinetic.project.openInEditor(file, line);
  } catch (e) {
    const message = ipcMessage(e);
    // No editor yet: the way forward is one click away, in Settings.
    if (message === NO_EDITOR) {
      useStore.getState().toast(message, "warn", [
        {
          label: "Open settings",
          run: () => openSettings({ settingId: "kinetic.editing.editorCommand" }),
        },
      ]);
    } else useStore.getState().toast(message, "bad");
  }
}

async function openClip(c: ClipError): Promise<void> {
  const where = await window.kinetic.project
    .locateClip({ clipId: c.clipId, component: c.component, kind: c.kind })
    .catch(() => null);
  if (!where) {
    useStore.getState().toast(`Couldn't find the code for clip ${c.clipId}`, "bad");
    return;
  }
  await openSource(where.file, where.line);
}

function place(p: Problem): string {
  if (p.file === undefined) return p.path.length > 0 ? p.path.join(".") : "";
  const at =
    p.line === undefined ? "" : `:${p.line}${p.column === undefined ? "" : `:${p.column}`}`;
  return `${p.file}${at}`;
}

function fromProject(p: Problem): ApiCheck {
  const target = p.file ?? (p.path.length > 0 ? "project.json" : undefined);
  return {
    severity: p.severity,
    message: p.message,
    code: p.code,
    where: place(p),
    ...(target !== undefined ? { open: () => void openSource(target, p.line) } : {}),
  };
}

function fromClip(c: ClipError): ApiCheck {
  return {
    severity: "error",
    message: c.message,
    code: c.kind,
    where: `${c.component}, frame ${c.frame}`,
    group: { id: c.clipId, title: `Clip ${c.clipId}` },
    open: () => void openClip(c),
  };
}

/** Registers the built-in sources through `api` (owner "checks"); returns one function that removes both. */
export function registerBuiltInCheckSources(api: KineticApi): Unregister {
  const offProject = api.registerCheckSource({
    id: "checks.project",
    get: () => allProblems(useStore.getState()).map(fromProject),
    subscribe: (onChange) => {
      let last = allProblems(useStore.getState());
      return useStore.subscribe((s) => {
        const next = allProblems(s);
        if (next === last) return;
        last = next;
        onChange();
      });
    },
  });
  try {
    const offClips = api.registerCheckSource({
      id: "checks.clips",
      get: () => useStore.getState().clipErrors.map(fromClip),
      subscribe: (onChange) => {
        let last = useStore.getState().clipErrors;
        return useStore.subscribe((s) => {
          if (s.clipErrors === last) return;
          last = s.clipErrors;
          onChange();
        });
      },
    });
    return () => {
      offClips();
      offProject();
    };
  } catch (e) {
    offProject();
    throw e;
  }
}
