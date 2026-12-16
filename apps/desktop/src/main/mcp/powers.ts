/**
 * What an allowed tool changes or exports a project with. Each power looks at the paths again, then
 * asks again, and only then acts: a handler may hold on to it, and the user may have said no since.
 * An edit does both once more under the write lock.
 */
import { createHash, randomUUID } from "node:crypto";
import type { Refusal } from "@kinetic/project";
import { agentOf } from "../../shared/change-by.js";
import { MAX_LABEL } from "../agent-write.js";
import { type ApplyResult, applyCalls, readCalls } from "../cli-apply.js";
import { loadProjectFolder } from "../project-folder.js";
import type { RenderHost } from "../render-host.js";
import type { Turn } from "./project-queue.js";
import { confine, resolveProject } from "./projects.js";
import type { SeenProjects } from "./seen.js";
import type { Asked, Powers } from "./tool.js";

export type PowerHost = Pick<RenderHost, "exportMp4">;

/** `turn`: the call's place among the edits, when it is one. */
export function powersOf(
  projects: readonly string[],
  renderHost: () => Promise<PowerHost>,
  seen: SeenProjects,
) {
  const server = randomUUID();
  /** A request's id in History: this server's own, and in the form a note takes, whatever the
      agent called it. */
  const requestOf = (id: string) =>
    createHash("sha256").update(`${server} ${id}`).digest("hex").slice(0, 32);
  return (agent: `agent:${string}`, { allowed, signal }: Asked, turn?: Turn): Powers => ({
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
          ...(label?.trim() ? { label: label.trim().slice(0, MAX_LABEL) } : {}),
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
    async exporting(dir, outFile, onProgress) {
      const project = await resolveProject(projects, dir);
      if (typeof project !== "string") return project;
      const file = await confine(project, outFile, "out_file");
      if (typeof file !== "string") return file;
      const host = await renderHost();
      const loaded = await loadProjectFolder(project);
      return (await allowed()) ?? host.exportMp4(loaded, file, onProgress, signal);
    },
  });
}
