/** What a screen reader hears of a clip just added (its name and its track) or a track. Said from the shell
    (`ClipAdded.tsx`), since clips are added with the Timeline closed too. */
import { t } from "../../../shared/strings/index.js";
import { notifyAll } from "../../listeners.js";

let said: { readonly n: number; readonly text: string } = { n: 0, text: "" };
const listeners = new Set<() => void>();

export const clipAdded = () => said;

function say(text: string): void {
  said = { n: said.n + 1, text };
  notifyAll(listeners, "added clip listener");
}

export const sayClipAdded = (clip: string, track: string): void =>
  say(t("timeline.clipAdded", { clip, track }));

export const sayClipsAdded = (count: number): void => say(t("import.clipsAdded", { count }));

export const sayTrackAdded = (track: string): void => say(t("timeline.trackAdded", { track }));

export function subscribeClipAdded(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
