/**
 * Dropping a project folder on the window opens it. Only a native drag carrying exactly one
 * folder shows the full-window "Open Project" overlay; a file, several items or a drag inside
 * the app (panels use pointer events, never native drag and drop) show nothing.
 *
 * While a drag is in flight the page can't read the dropped item, only its kind and type: a
 * folder is one "file" item with no type. At drop the folder is confirmed (an entry that is a
 * directory) before anything opens.
 */
import { useEffect, useState } from "react";
import { t, type UiText } from "../../shared/strings/index.js";
import { Announce } from "../look/kit/VisuallyHidden.js";
import { openProjectFolder } from "../project.js";
import { useStore } from "../store.js";

/** A dropped item that can't open: one toast, what failed and what to do. */
function refuse(what: UiText<"errorWhat">, fix: UiText<"errorFix">, tone: "warn" | "bad"): void {
  useStore.getState().toast(t("app.error.toast", { what, fix }), tone);
}

function carriesFiles(dt: DataTransfer | null): dt is DataTransfer {
  return dt !== null && Array.from(dt.types).includes("Files");
}
/** Exactly one item that may be a folder (kind "file", no type). */
function mayBeOneFolder(dt: DataTransfer): boolean {
  const first = dt.items[0];
  return dt.items.length === 1 && first?.kind === "file" && first.type === "";
}

export function FileDropOverlay() {
  const [over, setOver] = useState(false);

  useEffect(() => {
    // dragenter/dragleave fire for every element crossed; count them to know when the drag leaves.
    let depth = 0;
    const hide = () => {
      depth = 0;
      setOver(false);
    };
    const onEnter = (e: DragEvent) => {
      if (!carriesFiles(e.dataTransfer)) return;
      depth++;
      e.preventDefault();
      setOver(mayBeOneFolder(e.dataTransfer));
    };
    const onOver = (e: DragEvent) => {
      if (!carriesFiles(e.dataTransfer)) return;
      // Always cancel, or the page would navigate to a dropped file.
      e.preventDefault();
      const ok = mayBeOneFolder(e.dataTransfer);
      e.dataTransfer.dropEffect = ok ? "copy" : "none";
      setOver(ok);
    };
    const onLeave = (e: DragEvent) => {
      if (!carriesFiles(e.dataTransfer)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setOver(false);
    };
    const onDrop = (e: DragEvent) => {
      if (!carriesFiles(e.dataTransfer)) return;
      e.preventDefault();
      hide();
      const items = e.dataTransfer.items;
      const item = items.length === 1 ? items[0] : undefined;
      if (!item) {
        const what =
          items.length === 0
            ? t("drop.empty.what")
            : t("drop.several.what", { count: items.length });
        refuse(what, t("drop.several.fix"), "warn");
        return;
      }
      const file = item.getAsFile();
      if (!file || !item.webkitGetAsEntry()?.isDirectory) {
        const what = file ? t("drop.fileNamed.what", { file: file.name }) : t("drop.file.what");
        refuse(what, t("drop.file.fix"), "warn");
        return;
      }
      const dir = window.kinetic.project.pathForFile(file);
      if (dir === "") {
        refuse(t("drop.path.what", { folder: file.name }), t("drop.path.fix"), "bad");
        return;
      }
      void openProjectFolder(dir);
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
  }, []);

  // The live region is always on the page, so its text is noticed when the overlay appears.
  return (
    <>
      <Announce>{over ? t("drop.announce") : ""}</Announce>
      {over && (
        <div className="k-drop" data-drop-overlay>
          <div className="k-drop-card">
            <h2 className="k-drop-title">{t("drop.title")}</h2>
            <p className="k-drop-body">{t("drop.body")}</p>
          </div>
        </div>
      )}
    </>
  );
}
