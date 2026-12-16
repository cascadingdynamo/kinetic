/**
 * What an allowed tool changes or exports a project with. Each power looks at the paths again, then
 * asks again, and only then acts: a handler may hold on to it, and the user may have said no since.
 */
import type { Refusal } from "@kinetic/project";
import { agentOf } from "../../shared/change-by.js";
import { type ApplyResult, applyCalls } from "../cli-apply.js";
import { loadProjectFolder } from "../project-folder.js";
import type { RenderHost } from "../render-host.js";
import { confine, resolveProject } from "./projects.js";
import type { Asked, Powers } from "./tool.js";

export type PowerHost = Pick<RenderHost, "exportMp4">;

export const powersOf =
  (projects: readonly string[], renderHost: () => Promise<PowerHost>) =>
  (agent: `agent:${string}`, { allowed, signal }: Asked): Powers => ({
    async editing(dir, calls, operations, options) {
      const refused = (r: Refusal): ApplyResult => ({
        ok: false,
        refusal: { index: null, type: null, at: "", ...r },
      });
      const project = await resolveProject(projects, dir);
      if (typeof project !== "string") return refused(project);
      const no = await allowed();
      if (no) return refused(no);
      const by = agentOf(agent) as string;
      return applyCalls(project, calls, operations, {}, signal, { ...options, agent: by });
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
