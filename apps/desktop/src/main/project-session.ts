/**
 * The open project in the main process. Milestone 2 only reads the folder (never writes in it).
 * `open` loads it and sends the UI one payload with reason "open". Then the session watches the
 * folder: changes to project.json, components/ and the listed asset files are debounced into one
 * reload (reason "reload", `changed` = the relative paths). A broken change still sends a payload
 * (without `load`, so the UI keeps the last good project). If the folder itself disappears it
 * sends reason "gone" once and stops watching.
 */
import { type FSWatcher, watch } from "node:fs";
import { stat } from "node:fs/promises";
import { basename, join, resolve, sep } from "node:path";
import type { Problem } from "@kinetic/project";
import type { ProjectPayload } from "../shared/bridge.js";
import { buildLoadPayload } from "./load-payload.js";
import { type LoadedProject, loadProjectFolder } from "./project-folder.js";

const exists = (path: string, kind: "file" | "dir"): Promise<boolean> =>
  stat(path).then(
    (s) => (kind === "file" ? s.isFile() : s.isDirectory()),
    () => false,
  );

/** Events within this long of each other become one reload. */
export const RELOAD_DEBOUNCE_MS = 150;

/** Relative asset paths (posix style) the project lists, for deciding which file events matter. */
function assetPaths(json: unknown): string[] {
  const assets = (json as { assets?: unknown } | null)?.assets;
  if (!Array.isArray(assets)) return [];
  const out: string[] = [];
  for (const a of assets) {
    const path = (a as { path?: unknown } | null)?.path;
    if (typeof path === "string") out.push(path.split(sep).join("/").replace(/^\.\//, ""));
  }
  return out;
}

export class ProjectSession {
  private closed = false;
  private watcher: FSWatcher | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private changed = new Set<string>();
  private running = false;
  private assets = new Set<string>();
  private problems: Problem[] = [];
  private send: (p: ProjectPayload) => void = () => {};

  private constructor(readonly dir: string) {}

  private start(loaded: LoadedProject, send: (p: ProjectPayload) => void): void {
    this.send = send;
    this.remember(loaded);
    this.startWatcher();
  }

  private remember(loaded: LoadedProject): void {
    this.problems = loaded.problems;
    // A broken project.json keeps the asset list we had.
    if (loaded.json !== null) this.assets = new Set(assetPaths(loaded.json));
  }

  private startWatcher(): void {
    try {
      const w = watch(this.dir, { recursive: true }, (_event, name) => this.onEvent(name));
      w.on("error", () => void this.onWatchError());
      this.watcher = w;
    } catch {
      void this.onWatchError();
    }
  }

  private onEvent(name: string | Buffer | null): void {
    if (this.closed) return;
    // No name, or the watched folder itself: something big happened; reload and look.
    const rel = name === null || name === "" ? null : String(name).split(sep).join("/");
    if (rel !== null && !this.matters(rel)) return;
    this.changed.add(rel ?? "project.json");
    this.schedule();
  }

  private matters(rel: string): boolean {
    return rel === "project.json" || rel.startsWith("components/") || this.assets.has(rel);
  }

  private schedule(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.flush();
    }, RELOAD_DEBOUNCE_MS);
  }

  private async onWatchError(): Promise<void> {
    if (this.closed) return;
    this.watcher?.close();
    this.watcher = undefined;
    if (await exists(this.dir, "dir")) {
      this.startWatcher();
      this.changed.add("project.json");
      this.schedule();
    } else {
      this.goneNow();
    }
  }

  private goneNow(): void {
    if (this.closed || this.gone) return;
    this.gone = true;
    this.stopWatching();
    this.send({
      dir: this.dir,
      name: basename(this.dir),
      load: null,
      problems: this.problems,
      changed: [],
      reason: "gone",
    });
  }
  private gone = false;

  private stopWatching(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    this.watcher?.close();
    this.watcher = undefined;
  }

  private async flush(): Promise<void> {
    if (this.closed || this.gone) return;
    if (this.running) return; // the running reload schedules another when it ends
    this.running = true;
    try {
      const changed = [...this.changed].sort();
      this.changed.clear();
      if (!(await exists(this.dir, "dir"))) return this.goneNow();
      const loaded = await loadProjectFolder(this.dir);
      const load = await buildLoadPayload(loaded);
      if (this.closed || this.gone) return;
      this.remember(loaded);
      this.send({
        dir: this.dir,
        name: basename(this.dir),
        load,
        problems: loaded.problems,
        changed,
        reason: "reload",
      });
    } catch {
      // The folder changed under us (a file vanished mid-read); the events that did it come next.
      if (!this.closed && !(await exists(this.dir, "dir"))) this.goneNow();
      else if (!this.closed) {
        this.changed.add("project.json");
      }
    } finally {
      this.running = false;
      if (!this.closed && !this.gone && this.changed.size > 0) this.schedule();
    }
  }

  /** Opens `dir`. Rejects with a message fit to show the user when it cannot be opened. */
  static async open(dir: string, send: (p: ProjectPayload) => void): Promise<ProjectSession> {
    const abs = resolve(dir);
    if (!(await exists(abs, "dir"))) throw new Error("This folder doesn't exist");
    if (!(await exists(join(abs, "project.json"), "file"))) {
      throw new Error("No project.json in this folder");
    }
    const loaded = await loadProjectFolder(abs);
    const load = await buildLoadPayload(loaded);
    const session = new ProjectSession(abs);
    session.start(loaded, send);
    send({
      dir: abs,
      name: basename(abs),
      load,
      problems: loaded.problems,
      changed: [],
      reason: "open",
    });
    return session;
  }

  close(): void {
    this.closed = true;
    this.stopWatching();
  }

  get isWatching(): boolean {
    return this.watcher !== undefined;
  }

  get isClosed(): boolean {
    return this.closed;
  }
}
