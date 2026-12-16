/**
 * What an allowed tool changes or exports a project with. Each power looks at the paths again, then
 * asks again, and only then acts: a handler may hold on to it, and the user may have said no since.
 * An edit does both once more under the write lock, an export right before its video gets its name.
 */
import { createHash, randomUUID } from "node:crypto";
import { projectLength } from "@kinetic/engine";
import { isRefusal, type Refusal } from "@kinetic/project";
import { agentOf } from "../../shared/change-by.js";
import { type ApplyResult, applyCalls, readCalls } from "../cli-apply.js";
import { dropSecondName } from "../export-partial.js";
import { type LoadedProject, loadProjectFolder } from "../project-folder.js";
import type { RenderHost } from "../render-host.js";
import type { Turn } from "./edit-queue.js";
import { exportFile, failureOf, type Made, noteMade } from "./export-file.js";
import { resolveProject } from "./projects.js";
import type { SeenProjects } from "./seen.js";
import type { Asked, Powers } from "./tool.js";

export type PowerHost = Pick<RenderHost, "exportMp4">;

/** Stops an export right before its video gets its name. */
class NotAllowed extends Error {
  constructor(readonly refusal: Refusal) {
    super(refusal.message);
  }
}

/** `turn`: the call's place among the edits, when it is one. */
export function powersOf(
  projects: readonly string[],
  renderHost: () => Promise<PowerHost>,
  seen: SeenProjects,
  platform: NodeJS.Platform = process.platform,
) {
  const made: Made = new Map();
  const server = randomUUID();
  /** A request's id in History: this server's own, and in the form a note takes, whatever the
      agent called it. */
  const requestOf = (id: string) =>
    createHash("sha256").update(`${server} ${id}`).digest("hex").slice(0, 32);
  return (
    agent: `agent:${string}`,
    { categories, allowed, signal }: Asked,
    turn?: Turn,
  ): Powers => ({
    async editing(dir, given, operations, { readId, label, dryRun, request }) {
      const refused = (r: Refusal): ApplyResult => ({
        ok: false,
        refusal: { index: null, type: null, at: "", ...r },
      });
      const read = readCalls(given);
      if ("refusal" in read) return { ok: false, refusal: read.refusal };
      const { calls } = read;
      await turn?.wait(signal);
      const project = await resolveProject(projects, dir);
      if (typeof project !== "string") return refused(project);
      const no = await allowed();
      if (no) return refused(no);
      return seen.of(project).edit(readId, calls, operations, (check) =>
        applyCalls(project, calls, operations, {}, signal, {
          agent: agentOf(agent) as string,
          seen: check,
          ...(label?.trim() ? { label: label.trim() } : {}),
          ...(dryRun === undefined ? {} : { dryRun }),
          ...(request === undefined ? {} : { request: requestOf(request) }),
          // it may have waited for another write since
          allowed: async () => {
            const still = await resolveProject(projects, project);
            return typeof still === "string" ? allowed() : still;
          },
        }),
      );
    },
    async exporting(dir, outFile, { overwrite = false, onProgress }) {
      /** The project and the file as they are now, and whether the user still allows it. */
      const look = async (): Promise<
        | (Refusal & { fix?: string })
        | { loaded: LoadedProject; file: string; as: "new" | "replace" }
      > => {
        const project = await resolveProject(projects, dir);
        if (typeof project !== "string") return project;
        const loaded = await loadProjectFolder(project);
        const outside = categories.includes("outsideFiles");
        const { json } = loaded;
        // which files the project uses can't be told
        if (json === null)
          return {
            code: "export.blocked",
            message: "project.json can't be read, so nothing can be exported.",
            fix: "Fix what is wrong in project.json, or tell the user. Then export again.",
          };
        const target = await exportFile(project, outFile, {
          outside,
          overwrite,
          made,
          json,
          platform,
        });
        if (isRefusal(target)) return target;
        return (await allowed()) ?? { loaded, ...target };
      };
      const first = await look();
      if (isRefusal(first)) return first;
      const host = await renderHost();
      const { loaded, file } = first;
      try {
        // dropping it changes the video's times: without a new note it would be nobody's own
        if (first.as === "replace" && (await dropSecondName(file))) await noteMade(made, file);
        const r = await host.exportMp4(loaded, file, onProgress, signal, async () => {
          const last = await look();
          if (isRefusal(last)) throw new NotAllowed(last);
          if (last.file !== file) throw new Error(`cannot write ${file}: its folder was moved`);
          // shortcut: a change to this server's own video between this and the rename is lost
          return last.as;
        });
        await noteMade(made, file);
        const { json } = loaded;
        const { fps = 30 } = (json as { settings?: { fps?: number } }).settings ?? {};
        return { seconds: projectLength(json) / fps, ...r };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") {
          // a file was made there after the last look: refused as any other
          const now = await look();
          if (isRefusal(now)) return now;
        }
        const refusal = error instanceof NotAllowed ? error.refusal : failureOf(error);
        if (refusal === null) throw error;
        return refusal;
      }
    },
  });
}
