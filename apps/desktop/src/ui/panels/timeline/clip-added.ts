/** What a screen reader hears of a clip just added: its name and its track. Said from the shell
    (`ClipAdded.tsx`), since clips are added with the Timeline closed too. */
import { t } from "../../../shared/strings/index.js";
import { notifyAll } from "../../listeners.js";

let said: { readonly n: number; readonly text: string } = { n: 0, text: "" };
const listeners = new Set<() => void>();

export const clipAdded = () => said;

export function sayClipAdded(clip: string, track: string): void {
  said = { n: said.n + 1, text: t("timeline.clipAdded", { clip, track }) };
  notifyAll(listeners, "added clip listener");
}

export function subscribeClipAdded(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
