/**
 * What isn't saved, in one place: the project's changes a disk error kept (history.ts) and the
 * work editors hold outside project.json (`registerUnsavedSource`: Code Editor files, Safe Zones
 * drafts). The quit and close questions (shell/unsaved-ending.ts) and an export (export-job.ts)
 * ask here.
 */
import { answeredInTime, changesAnswered, unsavedCount } from "./history.js";

/** Work outside project.json that would be lost on quit. */
export interface UnsavedSource {
  /** One name per unsaved file or draft. A new draft can use its editor's name. */
  files(): readonly string[];
  /** Finish pending saves before deciding whether the quit needs a question. */
  flush?(): Promise<void>;
  /** Only where the video is made from its files: saves what is pending, false when what is on
      screen still isn't in them. `files` can hold more, such as replaced typing that Undo brings
      back, which no export waits for. */
  savedForVideo?(): Promise<boolean>;
  subscribe(fn: () => void): () => void;
  /** Release the hold for this quit, and write none of it from now on. Return how to take both back
      if the app runs on. */
  discard(): () => void;
}

const sources = new Set<UnsavedSource>();
export const unsavedSources: ReadonlySet<UnsavedSource> = sources;

const sourceListeners = new Set<() => void>();
export const sourcesChanged = () => {
  for (const fn of [...sourceListeners]) fn();
};
export function subscribeSources(fn: () => void): () => void {
  sourceListeners.add(fn);
  return () => sourceListeners.delete(fn);
}
const sourceSubs = new Map<UnsavedSource, () => void>();

/** Adds a source of unsaved changes to the held close and its question; returns its removal. */
export function registerUnsavedSource(src: UnsavedSource): () => void {
  sources.add(src);
  sourceSubs.set(src, src.subscribe(sourcesChanged));
  sourcesChanged();
  return () => {
    sources.delete(src);
    sourceSubs.get(src)?.();
    sourceSubs.delete(src);
    sourcesChanged();
  };
}

/** The files the sources hold unsaved, in order. */
export const sourceFiles = (): string[] => [...sources].flatMap((src) => [...src.files()]);

/** Everything unsaved: the project's changes and each source's files. */
export const unsavedTotal = (): number => unsavedCount() + sourceFiles().length;

/** Saves what the video is made from. Null once all of it is saved, else what isn't: "code" (a
    refused save) or "project" (changes the disk refused, or a save that takes too long). */
export async function unsavedForVideo(): Promise<"code" | "project" | null> {
  let code = true;
  const answered = await answeredInTime(
    (async () => {
      const saved = await Promise.all([...sources].map((src) => src.savedForVideo?.() ?? true));
      code = saved.every(Boolean);
      await changesAnswered();
    })(),
  );
  if (!code) return "code";
  return answered && unsavedCount() === 0 ? null : "project";
}
