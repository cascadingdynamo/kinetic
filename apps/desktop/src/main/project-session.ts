/**
 * The open project in the main process. Milestone 2 only reads the folder (never writes in it).
 * `open` loads it and sends the UI one payload with reason "open"; watching for changes
 * (reason "reload" / "gone") is added later.
 */
import { stat } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import type { ProjectPayload } from "../shared/bridge.js";
import { buildLoadPayload } from "./load-payload.js";
import { loadProjectFolder } from "./project-folder.js";

const exists = (path: string, kind: "file" | "dir"): Promise<boolean> =>
  stat(path).then(
    (s) => (kind === "file" ? s.isFile() : s.isDirectory()),
    () => false,
  );

export class ProjectSession {
  private closed = false;

  private constructor(readonly dir: string) {}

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
  }

  get isClosed(): boolean {
    return this.closed;
  }
}
