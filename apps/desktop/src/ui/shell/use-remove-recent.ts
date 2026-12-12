import { useEffect, useState } from "react";
import { mainDocument } from "../look/kit/host-window.js";
import { getRecent, type ProjectActionError, removeRecent } from "../project.js";

/** The removed shortcut can't take focus back. After the list updates and any
 * dialog closes, focus the neighbouring project, or Open if that was the last. */
export function useRemoveRecent(dialogOpen = false) {
  const [place, setPlace] = useState<number | null>(null);
  useEffect(() => {
    if (dialogOpen || place === null) return;
    setPlace(null);
    const doc = mainDocument();
    if (doc.activeElement !== doc.body && !doc.activeElement?.matches("main")) return;
    const rows = doc.querySelectorAll<HTMLButtonElement>(".k-start-recent-item");
    const next =
      rows[Math.min(place, rows.length - 1)] ??
      doc.querySelector<HTMLButtonElement>(".k-start-actions button:last-of-type");
    next?.focus();
  }, [place, dialogOpen]);
  return async (dir: string, report?: ProjectActionError) => {
    const index = getRecent().indexOf(dir);
    if (await removeRecent(dir, report)) setPlace(index);
  };
}
