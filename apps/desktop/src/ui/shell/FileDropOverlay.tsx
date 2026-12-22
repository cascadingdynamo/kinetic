/**
 * Files and folders dragged onto the window. One project folder opens, as Open Project does.
 * Anything else is imported into the open project (import-files.ts), and over the Timeline's
 * lanes it becomes clips where the lanes show it would go. With no project open files are
 * refused, and so is everything while a dialog covers an open project.
 *
 * While a drag is in flight the page can't read the dropped item, only its kind and type: a
 * folder is one "file" item with no type, and so is a file of a kind the system doesn't know
 * (HEIC on some). For one such item the overlay names no action, and the drop decides. A drag
 * inside the app shows nothing (panels use pointer events, never native drag and drop).
 */
import { useEffect, useState } from "react";
import { t, type UiText } from "../../shared/strings/index.js";
import { importFiles } from "../import-files.js";
import { modalOpen } from "../look/kit/close-guard.js";
import { mainDocument } from "../look/kit/host-window.js";
import { Announce } from "../look/kit/VisuallyHidden.js";
import type { Dragged } from "../panels/timeline/model/import-clips.js";
import { timelineViewport } from "../panels/timeline/viewport-handle.js";
import { isSwitchingProject, openProjectFolder } from "../project.js";
import { useStore } from "../store.js";

/** A dropped item that can't open: one toast, what failed and what to do. */
function refuse(what: UiText<"errorWhat">, fix: UiText<"errorFix">, tone: "warn" | "bad"): void {
  useStore.getState().toast(t("app.error.toast", { what, fix }), tone);
}

function carriesFiles(dt: DataTransfer | null): dt is DataTransfer {
  return dt !== null && Array.from(dt.types).includes("Files");
}
/** What the items' types tell of a drag. */
function draggedIn(dt: DataTransfer): Dragged & { count: number } {
  const types = Array.from(dt.items)
    .filter((i) => i.kind === "file")
    .map((i) => i.type);
  const of = (test: (type: string) => boolean) => types.filter(test).length;
  return {
    count: types.length,
    pictures: of((type) => type.startsWith("image/")),
    sounds: of((type) => type.startsWith("audio/")),
    unknown: of((type) => type === ""),
  };
}
/** A dialog covers the open project, or it is being closed. */
const covered = () =>
  modalOpen() || mainDocument().querySelector("dialog:modal") !== null || isSwitchingProject();

/** What the overlay says: a folder to open, files to import, or one item that may be either. */
type Over = { open: true } | { files: number } | { either: true };
const NOTHING: Dragged = { pictures: 0, sounds: 0, unknown: 0 };
const endTimelineDrag = () => timelineViewport()?.dragFiles?.(null, NOTHING);

/** What a drag may do here. `lanes`: the Timeline shows where the files would go. */
function answer(e: DragEvent, dt: DataTransfer): { over: Over | null; lanes: boolean } {
  const what = draggedIn(dt);
  const one = what.count === 1 && what.unknown === 1;
  const none = { over: null, lanes: false };
  if (!useStore.getState().project) return one ? { over: { open: true }, lanes: false } : none;
  if (what.count === 0 || covered()) return none;
  const place = timelineViewport()?.dragFiles?.({ x: e.clientX, y: e.clientY }, what) ?? null;
  // it may be a folder, which opens wherever it is dropped
  if (one) return { over: { either: true }, lanes: place !== null };
  if (place === "refused") return none;
  return { over: { files: what.count }, lanes: place !== null };
}

/** Answers the drags of files over the window. `tell`: what the overlay says now, and whether the
    Timeline shows it instead. Returns its end. */
export function watchFileDrags(tell: (over: Over | null, lanes: boolean) => void): () => void {
  // dragenter/dragleave fire for every element crossed; count them to know when the drag leaves.
  let depth = 0;
  const clear = () => {
    tell(null, false);
    endTimelineDrag();
  };
  const hide = () => {
    depth = 0;
    clear();
  };
  const show = (e: DragEvent, dt: DataTransfer) => {
    const now = answer(e, dt);
    // Always cancel, or the page would navigate to a dropped file.
    e.preventDefault();
    dt.dropEffect = now.over ? "copy" : "none";
    tell(now.over, now.lanes);
  };
  const onEnter = (e: DragEvent) => {
    if (!carriesFiles(e.dataTransfer)) return;
    depth++;
    show(e, e.dataTransfer);
  };
  const onOver = (e: DragEvent) => {
    if (carriesFiles(e.dataTransfer)) show(e, e.dataTransfer);
  };
  const onLeave = (e: DragEvent) => {
    if (!carriesFiles(e.dataTransfer)) return;
    depth = Math.max(0, depth - 1);
    if (depth === 0) clear();
  };
  const onDrop = (e: DragEvent) => {
    const dt = e.dataTransfer;
    if (!carriesFiles(dt)) return;
    e.preventDefault();
    const { project } = useStore.getState();
    const what = draggedIn(dt);
    const place =
      timelineViewport()?.dragFiles?.({ x: e.clientX, y: e.clientY }, what) ?? undefined;
    hide();
    if (project && covered()) return;
    const items = Array.from(dt.items).filter((i) => i.kind === "file");
    const [item, ...others] = items;
    if (!item) {
      refuse(t("drop.empty.what"), t("drop.several.fix"), "warn");
      return;
    }
    if (others.length > 0 && !project) {
      const count = items.length;
      refuse(t("drop.several.what", { count }), t("drop.several.fix"), "warn");
      return;
    }
    const file = item.getAsFile();
    const folder = others.length === 0 && item.webkitGetAsEntry()?.isDirectory === true;
    if (!project && !(file && folder)) {
      const what = file ? t("drop.fileNamed.what", { file: file.name }) : t("drop.file.what");
      refuse(what, t("drop.file.fix"), "warn");
      return;
    }
    if (file && folder) {
      const dir = window.kinetic.project.pathForFile(file);
      if (dir === "") refuse(t("drop.path.what", { folder: file.name }), t("drop.path.fix"), "bad");
      else void openProjectFolder(dir);
      return;
    }
    // main has their paths from the preload, which leaves out the same ones
    const onDisk = Array.from(dt.files).filter((f) => window.kinetic.project.pathForFile(f));
    if (onDisk.length === 0) {
      // such as a picture dragged out of a web page, which has no place on the disk
      refuse(t("import.noPath.what"), t("import.noPath.fix"), "bad");
      return;
    }
    void importFiles(onDisk.length, "drop", place === "refused" ? undefined : place);
  };
  window.addEventListener("dragenter", onEnter);
  window.addEventListener("dragover", onOver);
  window.addEventListener("dragleave", onLeave);
  window.addEventListener("drop", onDrop);
  window.addEventListener("dragend", hide);
  return () => {
    window.removeEventListener("dragenter", onEnter);
    window.removeEventListener("dragover", onOver);
    window.removeEventListener("dragleave", onLeave);
    window.removeEventListener("drop", onDrop);
    window.removeEventListener("dragend", hide);
  };
}

export function FileDropOverlay() {
  const [over, setOver] = useState<Over | null>(null);
  const [lanes, setLanes] = useState(false);
  useEffect(
    () =>
      watchFileDrags((now, onLanes) => {
        setOver((was) => (JSON.stringify(was) === JSON.stringify(now) ? was : now));
        setLanes(onLanes);
      }),
    [],
  );

  const said =
    over === null
      ? ""
      : "open" in over
        ? t("drop.announce")
        : "files" in over
          ? t("import.drop.announce", { count: over.files })
          : t("import.drop.either");
  // The live region is always on the page, so its text is noticed when the overlay appears.
  return (
    <>
      <Announce>{said}</Announce>
      {over && !lanes && (
        <div className="k-drop" data-drop-overlay>
          <div className="k-drop-card">
            {"open" in over && (
              <>
                <h2 className="k-drop-title">{t("drop.title")}</h2>
                <p className="k-drop-body">{t("drop.body")}</p>
              </>
            )}
            {"files" in over && (
              <h2 className="k-drop-title">{t("import.drop.title", { count: over.files })}</h2>
            )}
          </div>
        </div>
      )}
    </>
  );
}
