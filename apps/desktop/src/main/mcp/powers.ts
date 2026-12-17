/**
 * What an allowed tool changes or exports a project with. Each power looks at the paths again, then
 * asks again, and only then acts: a handler may hold on to it, and the user may have said no since.
 * An edit does both once more under the write lock. Under Ask First the `Action` they hand over says
 * exactly what they are about to do (run-tool.ts asks).
 */
import { createHash, randomUUID } from "node:crypto";
import { basename, relative } from "node:path";
import { createOperationContext, type Refusal, touchedValues } from "@kinetic/project";
import { agentOf } from "../../shared/change-by.js";
import {
  type AgentSettingsOptions,
  checkSetting,
  getSetting,
  listSettings,
  resetSetting,
  type SettingWritten,
  setSetting,
} from "../agent-settings.js";
import { type ApplyResult, applyCalls, type Planned, readCalls } from "../cli-apply.js";
import { loadProjectFolder } from "../project-folder.js";
import type { ChangeDocs } from "../project-write.js";
import type { RenderHost } from "../render-host.js";
import { revisionOf } from "../revision-of.js";
import { questionAbout } from "../setting-question.js";
import { MAX_OLD_VALUE } from "./budgets.js";
import type { Turn } from "./edit-queue.js";
import { isObj, type Obj } from "./items.js";
import { confine, resolveProject } from "./projects.js";
import { quote, quotePath } from "./quote.js";
import type { SeenProjects } from "./seen.js";
import type { Action, Asked, Powers, SettingsReader } from "./tool.js";

export type PowerHost = Pick<RenderHost, "exportMp4">;

/** The settings these tools reach, and where their values are. */
export type Profile = Pick<AgentSettingsOptions, "userDataDir" | "settings">;

export const settingsReader = (profile: Profile): SettingsReader => {
  const at = (dir?: string) => ({ ...profile, ...(dir === undefined ? {} : { projectDir: dir }) });
  return { list: (dir) => listSettings(at(dir)), get: (id, dir) => getSetting(id, at(dir)) };
};

const isLong = (value: unknown) => JSON.stringify(value).length > MAX_OLD_VALUE;
const VALUE_TOO_LONG = {
  code: "setting.valueTooLong",
  message: `The new value is longer than ${MAX_OLD_VALUE} characters of JSON: no tool here could read it back. Use a shorter value.`,
  field: "value",
  fix: "Nothing was changed. Give a shorter value.",
};
const oldValueTooLong = (id: string) => ({
  code: "setting.oldValueTooLong",
  message: `The value there is now is longer than ${MAX_OLD_VALUE} characters of JSON: this tool couldn't give it back, and Undo doesn't reach this setting. Use Kinetic itself to change "${id}".`,
  fix: "Nothing was changed. Ask the user to change it in Kinetic.",
});

const OUTDATED: Refusal & { fix: string } = {
  code: "approval.outdated",
  message: "The project changed after Kinetic's question was answered. Nothing was changed.",
  fix: "Call `find` again. If the edit still fits, make it again: Kinetic asks once more.",
};

/** Ends the question about an edit that changes nothing: its answer is ready. */
const NOTHING: Refusal = { code: "approval.nothing", message: "The edit changes nothing." };

const listOf = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : []);

/** What a change does, as the end of "wants to". Every kind of thing it touches is in it, however
    many values that are. */
function changesOf({ before, after }: ChangeDocs): string {
  let settings = false;
  let others = false;
  const [was, now] = [before, after].map((doc) => {
    const tracks = listOf(doc.tracks);
    const ids = (list: Obj[]) => {
      const each = new Set(list.map((x) => x.id));
      // an id that is there twice: one of the two may go and no count shows it
      if (each.size < list.length) others = true;
      return each;
    };
    return { track: ids(tracks), clip: ids(tracks.flatMap((t) => listOf(t.clips))) };
  }) as [Record<"clip" | "track", Set<unknown>>, Record<"clip" | "track", Set<unknown>>];
  const touched = { clip: new Set<unknown>(), track: new Set<unknown>() };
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
  if (others || parts.length === 0) parts.push("change other things");
  const last = parts.pop() as string;
  return parts.length > 0 ? `${parts.join(", ")} and ${last}` : last;
}

/** `turn`: the call's place among the edits, when it is one. */
export function powersOf(
  projects: readonly string[],
  renderHost: () => Promise<PowerHost>,
  seen: SeenProjects,
  profile: Profile,
) {
  const server = randomUUID();
  /** A request's id in History: this server's own, and in the form a note takes, whatever the
      agent called it. */
  const requestOf = (id: string) =>
    createHash("sha256").update(`${server} ${id}`).digest("hex").slice(0, 32);
  const refused = (r: Refusal): Extract<ApplyResult, { ok: false }> => ({
    ok: false,
    refusal: { index: null, type: null, at: "", ...r },
  });
  return (
    agent: `agent:${string}`,
    { allowed, signal, setting: own }: Asked,
    turn?: Turn,
  ): Powers => ({
    async editing(dir, given, operations, { readId, label, dryRun, request }) {
      const read = readCalls(given);
      if ("refusal" in read) return { ok: false, refusal: read.refusal };
      const { calls } = read;
      await turn?.wait(signal);
      const project = await resolveProject(projects, dir);
      if (typeof project !== "string") return refused(project);
      const own = {
        agent: agentOf(agent) as string,
        ...(label?.trim() ? { label: label.trim() } : {}),
        ...(request === undefined ? {} : { request: requestOf(request) }),
      };
      // the version a question was about: the write must find the same one
      let about: string | undefined;
      // the question is worked out with the write's own check, so none is put about an edit that
      // the write would refuse
      return seen.of(project).edit(readId, calls, operations, async (check) => {
        let nothing: ApplyResult | undefined;
        const action: Action = dryRun
          ? {}
          : {
              ask: async () => {
                // ids of its own: the write's are left for the write
                const ctx = { ...operations, newId: createOperationContext().newId };
                const plans: Planned[] = [];
                const planned = (p: Planned) => void plans.push(p);
                const look = { ...own, seen: check, dryRun: true, planned };
                const preview = await applyCalls(project, calls, ctx, {}, signal, look);
                if (!preview.ok) return preview.refusal;
                const [plan] = plans as [Planned];
                if (!preview.wouldWrite) {
                  const { dryRun: _, wouldWrite: __, ...answer } = preview;
                  nothing = answer;
                  return NOTHING;
                }
                about = revisionOf(plan.bytes);
                return {
                  wants: `${changesOf(plan.docs)} in ${quote(basename(project))}`,
                  exact: { project, revision: about, calls: plan.calls, ...own },
                };
              },
            };
        const no = await allowed(action);
        if (no) return nothing ?? refused(no);
        return applyCalls(project, calls, operations, {}, signal, {
          ...own,
          seen: check,
          ...(dryRun === undefined ? {} : { dryRun }),
          // it may have waited for another write since
          allowed: async (bytes) => {
            const still = await resolveProject(projects, project);
            if (typeof still !== "string") return still;
            const no = await allowed(action);
            return no ?? (about !== undefined && about !== revisionOf(bytes) ? OUTDATED : null);
          },
        });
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
    async setting(id, change, { project: given, readId, request }) {
      const scope = profile.settings.find((d) => d.id === id)?.scope;
      const inProject = scope === "project" || scope === "project-local";
      const edits = scope === "project";
      await turn?.wait(signal);
      const project = inProject ? await resolveProject(projects, given) : undefined;
      // none named: what the setting's own level says comes first
      if (typeof project === "object" && given !== undefined) return project;
      const told = (r: Refusal) =>
        r.code === "setting.needsProject" &&
        typeof project === "object" &&
        project.code !== "project.needed"
          ? project
          : r;
      const options: AgentSettingsOptions = {
        ...profile,
        agent: agentOf(agent) as string,
        signal,
        ...(typeof project === "string"
          ? {
              projectDir: project,
              // it may have waited for another write since
              allowed: async () => {
                const still = await resolveProject(projects, project);
                return typeof still === "string" ? null : still;
              },
            }
          : {}),
        ...(own?.approval ? { approval: own.approval } : {}),
      };
      const run = async (
        given: AgentSettingsOptions,
      ): Promise<SettingWritten | { ok: false; refusal: Refusal }> => {
        for (let o = given; ; ) {
          const check = await checkSetting(id, change, o);
          if (!check.ok) return check;
          const { asks, def, was } = check;
          if (change && isLong(change.value)) return { ok: false, refusal: VALUE_TOO_LONG };
          // the answer is the only way back, but for a default and for what Undo reaches
          const lost = was.stored && !edits && isLong(was.value);
          if (lost && !asks) return { ok: false, refusal: oldValueTooLong(id) };
          const write = (more: Pick<AgentSettingsOptions, "says">) =>
            change
              ? setSetting(id, change.value, { ...o, ...more })
              : resetSetting(id, { ...o, ...more });
          if (!asks) return write({});
          const says = await questionAbout({
            def,
            was: was.value,
            change,
            lost,
            ...(typeof project === "string" ? { project } : {}),
          });
          if (says === null) return { ok: false, refusal: asks.refusal };
          if (o.approval) {
            const r = await write({ says });
            // an approval of something else, a late or used one, or the value changed while the write
            // waited: asked again, about what is there now
            if (r.ok || r.refusal.code !== asks.refusal.code) return r;
            const { approval: _, ...without } = o;
            o = without;
            continue;
          }
          const question = { wants: says, exact: { ...asks.exact, says } };
          return { ok: false, refusal: own?.question(question) ?? asks.refusal };
        }
      };
      if (!edits || typeof project !== "string") {
        const r = await run(options);
        return r.ok ? r : told(r.refusal);
      }
      // what would be refused whatever the agent has seen, before it is sent to look
      const first = await checkSetting(id, change, options);
      if (!first.ok) return first.refusal;
      let done: SettingWritten | undefined;
      const calls = [{ type: "setProjectPref", payload: { id, ...change } }];
      const r = await seen
        .of(project)
        .edit(readId, calls, createOperationContext(), async (check) => {
          const named = request === undefined ? {} : { request: requestOf(request) };
          const r = await run({ ...options, ...named, seen: check });
          if (!r.ok) return refused(r.refusal);
          done = r;
          return r.change as ApplyResult;
        });
      return r.ok ? (done as SettingWritten) : r.refusal;
    },
  });
}
