import { sameDocument } from "@kinetic/project";
import type { ProjectState } from "../../store.js";

/** A preceding save can reload project.json during the next drag. History overlays the
 * current gesture on it. Compare only on a full reload, never on pointer moves (those
 * reuse the assets). A media change can alter a picture without changing its document. */
export function samePicture(before: ProjectState | null, now: ProjectState | null): boolean {
  if (!before || !now) return false;
  if (before.load === now.load) return true;
  return (
    before.load.assets !== now.load.assets &&
    now.reloadedFiles?.length === 1 &&
    now.reloadedFiles[0] === "project.json" &&
    now.sessionId === before.sessionId &&
    now.dir === before.dir &&
    now.load.readOnly === before.load.readOnly &&
    now.load.componentCode === before.load.componentCode &&
    sameDocument(now.load.project, before.load.project)
  );
}
