import { useSyncExternalStore } from "react";
import { Announce } from "../../look/kit/VisuallyHidden.js";
import { clipAdded, subscribeClipAdded } from "./clip-added.js";

/** Says each clip added, for the whole app (`clip-added.ts`). */
export function ClipAdded() {
  const { n, text } = useSyncExternalStore(subscribeClipAdded, clipAdded);
  return <Announce nth={n}>{text}</Announce>;
}
