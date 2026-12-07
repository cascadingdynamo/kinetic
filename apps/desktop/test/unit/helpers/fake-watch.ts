/**
 * A stand-in for `fs.watch` (ProjectSession's `WatchFolder` seam, issue #129): the test says when
 * a watch hears a change (`emit`) or fails (`fail`), so no test waits on the OS's events.
 */
import type { FolderWatch, WatchFolder } from "../../../src/main/project-session.js";

interface Watch {
  path: string;
  recursive: boolean;
  onChange: (name: string | null) => void;
  onError: ((e: unknown) => void)[];
  closed: boolean;
}

export interface FakeWatch {
  watch: WatchFolder;
  /** Each open watch on `path` hears that `name` changed (null: the OS didn't say what). */
  emit(path: string, name: string | null): void;
  /** Each open watch on `path` fails with `e`. */
  fail(path: string, e: unknown): void;
  /** Starting a watch on a path for which this gives an error throws it (the OS refuses). */
  refuse(fn: ((path: string) => unknown) | undefined): void;
  /** The paths watched now. */
  open(): string[];
}

export function fakeWatch(): FakeWatch {
  const watches: Watch[] = [];
  let refusal: ((path: string) => unknown) | undefined;
  const live = (path: string) => watches.filter((w) => w.path === path && !w.closed);
  return {
    watch(path, recursive, onChange): FolderWatch {
      const e = refusal?.(path);
      if (e !== undefined) throw e;
      const w: Watch = { path, recursive, onChange, onError: [], closed: false };
      watches.push(w);
      return {
        close: () => {
          w.closed = true;
        },
        onError: (fn) => {
          w.onError.push(fn);
        },
      };
    },
    emit(path, name) {
      for (const w of live(path)) w.onChange(name);
    },
    fail(path, e) {
      for (const w of live(path)) for (const fn of w.onError) fn(e);
    },
    refuse(fn) {
      refusal = fn;
    },
    open: () => watches.filter((w) => !w.closed).map((w) => w.path),
  };
}
