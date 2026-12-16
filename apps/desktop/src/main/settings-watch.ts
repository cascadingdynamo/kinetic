/**
 * Hears another process (`kinetic settings`, #104) write settings.json or machine.json while the app
 * is open, so the window shows the new value at once. Only a convenience: a save never depends on
 * it (`KeyedFile` reads the file again under the write lock before each write). A file that is a
 * link elsewhere is not heard; its values arrive with the app's next save or start.
 */
import { RELOAD_DEBOUNCE_MS, type WatchFolder, watchFolder } from "./project-session.js";

const FILES = new Set<string | null>(["settings.json", "machine.json", null]);

/** Calls `refresh` once the watch has begun (a change since the files were read), then after a
    change of either file in `dir`, once per burst; returns the stop. */
export function watchSettings(
  dir: string,
  refresh: () => void,
  watch: WatchFolder = watchFolder,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const w = watch(dir, false, (name) => {
      if (!FILES.has(name)) return;
      clearTimeout(timer);
      timer = setTimeout(refresh, RELOAD_DEBOUNCE_MS);
    });
    w.onError(() => w.close());
    refresh();
    return () => {
      clearTimeout(timer);
      w.close();
    };
  } catch {
    return () => {}; // the OS refuses a watch
  }
}
