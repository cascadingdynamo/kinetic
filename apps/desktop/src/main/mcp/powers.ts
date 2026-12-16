/**
 * What an allowed tool changes or exports a project with. Each power looks at the paths again, then
 * asks again, and only then acts: a handler may hold on to it, and the user may have said no since.
 * An edit does both once more under the write lock. Under Ask First the `Action` they hand over says
 * exactly what they are about to do (run-tool.ts asks).
 */
import { basename, relative } from "node:path";
import { createOperationContext, type Refusal, touchedValues } from "@kinetic/project";
import { agentOf } from "../../shared/change-by.js";
import { type ApplyResult, applyCalls, type Planned } from "../cli-apply.js";
import { loadProjectFolder } from "../project-folder.js";
import type { ChangeDocs } from "../project-write.js";
import type { RenderHost } from "../render-host.js";
import { revisionOf } from "../revision-of.js";
import { quote, quotePath } from "./approval.js";
import { isObj, type Obj } from "./items.js";
import { confine, resolveProject } from "./projects.js";
import type { Action, Asked, Powers } from "./tool.js";

export type PowerHost = Pick<RenderHost, "exportMp4">;

const OUTDATED: Refusal & { fix: string } = {
  code: "approval.outdated",
  message: "The project changed after Kinetic's question was answered. Nothing was changed.",
  fix: "Read the project again. If the edit still fits, call again: Kinetic asks once more.",
};

/** Ends the question about an edit that changes nothing: its answer is ready. */
const NOTHING: Refusal = { code: "approval.nothing", message: "The edit changes nothing." };

const listOf = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : []);

/** What a change does, as the end of "wants to". Every kind of thing it touches is in it, however
    many values that are. */
function changesOf({ before, after }: ChangeDocs): string {
  const [was, now] = [before, after].map((doc) => {
    const tracks = listOf(doc.tracks);
    const ids = (list: Obj[]) => new Set(list.map((x) => x.id));
    return { track: ids(tracks), clip: ids(tracks.flatMap((t) => listOf(t.clips))) };
  }) as [Record<"clip" | "track", Set<unknown>>, Record<"clip" | "track", Set<unknown>>];
  const touched = { clip: new Set<unknown>(), track: new Set<unknown>() };
  let settings = false;
  let others = false;
  for (const t of touchedValues(before, after, Number.POSITIVE_INFINITY)) {
    if ("file" in t) continue;
    const [list, id, member, ...rest] = t.path;
    if (t.clip !== undefined) touched.clip.add(t.clip);
    else if (list === "settings") settings = true;
    else if (list !== "tracks" || id === undefined || id.startsWith("#")) others = true;
    // a clip put in or taken out is said with the clips
    else if (member !== "clips" || rest.length === 0 || rest[0] === "#order") touched.track.add(id);
  }
  const parts: string[] = [];
  for (const kind of ["clip", "track"] as const) {
    const say = (verb: string, ids: Iterable<unknown>, where: (id: unknown) => boolean) => {
      const n = [...ids].filter(where).length;
      if (n > 0) parts.push(`${verb} ${n} ${kind}${n === 1 ? "" : "s"}`);
    };
    say("change", touched[kind], (id) => was[kind].has(id) && now[kind].has(id));
    say("add", now[kind], (id) => !was[kind].has(id));
    say("remove", was[kind], (id) => !now[kind].has(id));
  }
  if (settings) parts.push("change video settings");
  if (others) parts.push("change other things");
  const last = parts.pop() ?? "change other things";
  return parts.length > 0 ? `${parts.join(", ")} and ${last}` : last;
}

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
      // the version a question was about: the write must find the same one
      let about: string | undefined;
      let nothing: ApplyResult | undefined;
      const own = { ...options, agent: agentOf(agent) as string };
      const action: Action = options?.dryRun
        ? {}
        : {
            ask: async () => {
              // ids of its own: the write's are left for the write
              const ctx = { ...operations, newId: createOperationContext().newId };
              const plans: Planned[] = [];
              const planned = (p: Planned) => void plans.push(p);
              const look = { ...own, dryRun: true, planned };
              const preview = await applyCalls(project, calls, ctx, {}, signal, look);
              if (!preview.ok) return preview.refusal;
              const [plan] = plans as [Planned];
              if (!preview.wouldWrite) {
                const { dryRun: _, wouldWrite: __, ...answer } = preview;
                nothing = answer;
                return NOTHING;
              }
              about = revisionOf(plan.bytes);
              const { read: _, ...said } = own;
              return {
                wants: `${changesOf(plan.docs)} in ${quote(basename(project))}`,
                exact: { project, revision: about, calls: plan.calls, ...said },
              };
            },
          };
      const no = await allowed(action);
      if (no) return nothing ?? refused(no);
      return applyCalls(project, calls, operations, {}, signal, {
        ...own,
        // it may have waited for another write since
        allowed: async (bytes) => {
          const still = await resolveProject(projects, project);
          if (typeof still !== "string") return still;
          const no = await allowed(action);
          return no ?? (about !== undefined && about !== revisionOf(bytes) ? OUTDATED : null);
        },
      });
    },
    async exporting(dir, outFile, onProgress) {
      const project = await resolveProject(projects, dir);
      if (typeof project !== "string") return project;
      const file = await confine(project, outFile, "out_file");
      if (typeof file !== "string") return file;
      const host = await renderHost();
      const loaded = await loadProjectFolder(project);
      const revision = loaded.bytes && revisionOf(loaded.bytes);
      const code = loaded.componentCode;
      const action: Action = {
        ask: async () => ({
          wants: `export ${quote(basename(project))} to ${quotePath(relative(project, file))}`,
          exact: { project, revision, code, file },
        }),
      };
      return (await allowed(action)) ?? host.exportMp4(loaded, file, onProgress, signal);
    },
  });
