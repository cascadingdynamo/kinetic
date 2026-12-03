/**
 * VisuallyHidden: words for assistive technology that take no room on screen. `Announce` is a
 * live region made of them: it is always on the page, so a screen reader notices when its text
 * changes (a region added together with its text is often missed).
 * `describes` (with an `id`): the words are read only as a control's description (its
 * `aria-describedby` names the id), never as page text of their own.
 */
import { type ReactNode, useEffect, useRef, useState } from "react";

/** The least time between two announcements; the last text always follows. */
const ANNOUNCE_GAP_MS = 1000;

export function VisuallyHidden({
  children,
  id,
  describes,
}: {
  children: ReactNode;
  id?: string;
  describes?: boolean;
}) {
  return (
    <span id={id} className="k-visually-hidden" aria-hidden={describes ? true : undefined}>
      {children}
    </span>
  );
}

/** `value`, but changing at most once per ANNOUNCE_GAP_MS; the latest value always arrives. */
function useSpaced(value: string): string {
  const [shown, setShown] = useState(value);
  const last = useRef(0);
  useEffect(() => {
    if (value === shown) return;
    const wait = Math.max(0, last.current + ANNOUNCE_GAP_MS - Date.now());
    const timer = setTimeout(() => {
      last.current = Date.now();
      setShown(value);
    }, wait);
    return () => clearTimeout(timer);
  }, [value, shown]);
  return shown;
}

/**
 * A polite live region (`role="status"`), or an assertive one (`role="alert"`) when `urgent`.
 * It is on the page from the first render and its text changes at most once a second (counts
 * that churn are not read out each time), the final text always last. `nth` counts the events
 * the text reports: a new `nth` says the text again even when it is the same as last time (a
 * repeated event), as a fresh node in the region.
 */
export function Announce({
  children,
  urgent = false,
  nth = 0,
}: {
  children: string;
  urgent?: boolean;
  nth?: number;
}) {
  const [n, text] = JSON.parse(useSpaced(JSON.stringify([nth, children]))) as [number, string];
  return (
    <span className="k-visually-hidden" role={urgent ? "alert" : "status"}>
      <span key={n}>{text}</span>
    </span>
  );
}
