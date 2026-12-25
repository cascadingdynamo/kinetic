/**
 * What an allowed tool changes or exports a project with. Each power looks at the paths again, then
 * asks again, and only then acts: a handler may hold on to it, and the user may have said no since.
 * An edit does both once more under the write lock, an export right before its video gets its name.
 * Under Ask First the `Action` they hand over says exactly what they are about to do (run-tool.ts asks).
 */

import { createHash, randomUUID } from "node:crypto";
import { readlink } from "node:fs/promises";
import path, { basename, dirname, relative } from "node:path";
import {
  BUILTIN_COMPONENTS,
  BUILTIN_MODIFIERS,
  dotted,
  projectLength,
  quoted,
  type Sentence,
  say,
} from "@kinetic/engine";
import {
  createOperationContext,
  isRefusal,
  type OperationContext,
  type ProjectDoc,
  type Refusal,
  touchedValues,
  validateProject,
} from "@kinetic/project";
import type { Diagnostics } from "../../diagnostics/index.js";
import { agentOf } from "../../shared/change-by.js";
import { clipName } from "../../shared/clip-name.js";
import type { StarterFont } from "../../shared/starter-fonts.js";
import { exportFrames, MAX_CELLS } from "../../worker/protocol.js";
import { storedUserSettings } from "../agent-access.js";
import { DraftError, draftRefusal, readDraft } from "../agent-drafts.js";
import { bringIn, namedFiles, starterFonts } from "../agent-import.js";
import {
  type AgentSettingsOptions,
  checkSetting,
  getSetting,
  listSettings,
  resetSetting,
  type SettingWritten,
  setSetting,
} from "../agent-settings.js";
import { SETTING_NOT_IN_DRAFT, type WorkMode, workModeOf } from "../agent-work-mode.js";
import { type ApplyResult, applyCalls, type Planned, readCalls } from "../cli-apply.js";
import { readDraftView, readViewOf } from "../draft-view.js";
import { checkWarnings, STALL_MS, soundFacts } from "../export-checks.js";
import type { RefusedFile } from "../import-files.js";
import { type LoadedProject, loadProjectFolder } from "../project-folder.js";
import type { ChangeDocs } from "../project-write.js";
import type { RenderHost } from "../render-host.js";
import { hashOf, revisionOf } from "../revision-of.js";
import { questionAbout } from "../setting-question.js";
import type { ResourceFolder } from "../starter-font.js";
import { wayOut } from "../way-out.js";
import { MAX_OLD_VALUE, sizeOf } from "./budgets.js";
import type { Turn } from "./edit-queue.js";
import {
  badName,
  blocked,
  dropOwnSecondName,
  errorsOf,
  exportFile,
  exportRange,
  failureOf,
  type Made,
  NOTHING_TO_EXPORT,
  notAsAsked,
  noteMade,
} from "./export-file.js";
import { inputsOf } from "./input-evidence.js";
import { isObj, type Obj } from "./items.js";
import { asarRefused, outsideRefusal, resolveProject } from "./projects.js";
import { exactly, quote, quotePath, shownWhole } from "./quote.js";
import type { SeenProjects } from "./seen.js";
import type { Action, Asked, Drafted, Powers, ReadView, SettingsReader } from "./tool.js";
import { span } from "./tools/check.js";

export type PowerHost = Pick<RenderHost, "exportMp4" | "checkExport">;

/** The settings these tools reach, and where their values are. */
export type Profile = Pick<AgentSettingsOptions, "userDataDir" | "settings">;

export const settingsReader = (profile: Profile): SettingsReader => {
  const at = (dir?: string) => ({ ...profile, ...(dir === undefined ? {} : { projectDir: dir }) });
  return { list: (dir) => listSettings(at(dir)), get: (id, dir) => getSetting(id, at(dir)) };
};

const isLong = (value: unknown) => sizeOf(value) > MAX_OLD_VALUE;
const VALUE_TOO_LONG = {
  code: "setting.valueTooLong",
  message: say`The new value is longer than ${MAX_OLD_VALUE} characters of JSON: no tool here could read it back. Use a shorter value.`,
  field: "value",
  fix: say`Nothing was changed. Give a shorter value.`,
};
const oldValueTooLong = (id: string) => ({
  code: "setting.oldValueTooLong",
  message: say`The value there is now is longer than ${MAX_OLD_VALUE} characters of JSON: this tool couldn't give it back, and Undo doesn't reach this setting. Use Kinetic itself to change ${quoted(id)}.`,
  fix: say`Nothing was changed. Ask the user to change it in Kinetic.`,
});

/** Stops an export right before its video gets its name. */
class NotAllowed extends Error {
  constructor(readonly refusal: Refusal) {
    super(refusal.message);
  }
}

const OUTDATED: Refusal & { fix: Sentence } = {
  code: "approval.outdated",
  message: say`The project changed after Kinetic's question was answered. Nothing was changed.`,
  fix: say`Call \`find\` again. If the edit still fits, make it again: Kinetic asks once more.`,
};

/** Ends the question about an edit that changes nothing: its answer is ready. */
const NOTHING: Refusal = { code: "approval.nothing", message: say`The edit changes nothing.` };

/** An edit that would be a draft, without a request to keep it under (#401). */
const NO_REQUEST_ID: Refusal & { fix: Sentence } = {
  code: "arguments.missing",
  message: say`A draft needs a request_id.`,
  fix: say`Give request_id.`,
};

const CANT_SHOW: Refusal & { fix: Sentence } = {
  code: "import.cantShow",
  message: say`Kinetic must ask the user first, and its question can't show the paths of \`files\` exactly: they are too long, or a name has characters it can't show, as some emoji have.`,
  field: "files",
  fix: say`Give fewer files in one call. For a name with such characters, ask the user to rename the file, or to add it in Kinetic.`,
};
const CANT_SHOW_OUT: Refusal & { fix: Sentence } = {
  code: "export.cantShow",
  message: say`Kinetic must ask the user first, and its question can't show \`out_file\` exactly: it is too long, or has characters it can't show, as some emoji have.`,
  field: "out_file",
  fix: say`Give a shorter path, without such characters.`,
};

const listOf = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : []);

/** How many names the question gives for each thing done to clips. */
const MAX_NAMED = 3;

/** What the project's components are, null while that isn't known. */
type Components = OperationContext["components"];

/** The names the Timeline shows for some of `clips`, in brackets after their number: one that
    several have is there once, with how many. Nothing when none can be read. */
function namesOf(clips: readonly Obj[], components: Components, assets: unknown): string {
  const counts = new Map<string, number>();
  for (const clip of clips) {
    const name = quote(clipName(clip, components, assets));
    // one that draws nothing is only counted
    if (name.slice(1, -1).trim() !== "") counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const shown = [...counts].slice(0, MAX_NAMED);
  if (shown.length === 0) return "";
  const left = clips.length - shown.reduce((sum, [, n]) => sum + n, 0);
  const all = shown.map(([name, n]) => (n > 1 ? `${n} × ${name}` : name));
  if (left > 0) all.push(`${left} more`);
  const last = all.pop() as string;
  return ` (${all.length > 0 ? `${all.join(", ")} and ${last}` : last})`;
}

/** What a change does, as the end of "wants to". Every kind of thing it touches is in it, however
    many values that are, and a few of the clips by the names they have now. */
function changesOf({ before, after }: ChangeDocs, components: Components): string {
  let settings = false;
  let others = false;
  let twice = false;
  const [was, now] = [before, after].map((doc) => {
    const tracks = listOf(doc.tracks);
    const ids = (list: Obj[]) => {
      const each = new Map(list.map((x) => [x.id, x] as const));
      // an id that is there twice: one of the two may go and no count shows it
      if (each.size < list.length) others = twice = true;
      return each;
    };
    return { track: ids(tracks), clip: ids(tracks.flatMap((t) => listOf(t.clips))) };
  }) as [Record<"clip" | "track", Map<unknown, Obj>>, Record<"clip" | "track", Map<unknown, Obj>>];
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
      const found = [...ids].filter(where);
      const n = found.length;
      if (n === 0) return;
      const from = verb === "add" ? now : was;
      // with an id that is there twice, a name could be the other one's
      const names =
        kind === "clip" && !twice
          ? namesOf(
              found.map((id) => from.clip.get(id) as Obj),
              components,
              (verb === "add" ? after : before).assets,
            )
          : "";
      parts.push(`${verb} ${n} ${kind}${n === 1 ? "" : "s"}${names}`);
    };
    say("change", touched[kind], (id) => was[kind].has(id) && now[kind].has(id));
    say("add", now[kind].keys(), (id) => !was[kind].has(id));
    say("remove", was[kind].keys(), (id) => !now[kind].has(id));
  }
  if (settings) parts.push("change video settings");
  if (others || parts.length === 0) parts.push("change other things");
  const last = parts.pop() as string;
  return parts.length > 0 ? `${parts.join(", ")} and ${last}` : last;
}

const LOOKS_SAME: Refusal & { fix: Sentence } = {
  code: "path.unusable",
  message: say`Kinetic must ask the user first, and its question can't tell this project from another one this server reaches: the names of their folders look the same in it.`,
  field: "project",
  fix: say`Nothing was changed. Ask the user to rename one of the two folders, then to start the server again with the new name.`,
};

/** The project as a question names it, of those the server reaches: with its folder when another of
    them has the same name, and a refusal when that one would still read the same. */
function projectNamed(project: string, projects: readonly string[]): string | typeof LOOKS_SAME {
  const name = exactly(basename(project));
  const same = projects.filter((p) => p !== project && exactly(basename(p)) === name);
  if (same.length === 0) return name;
  const folder = exactly(dirname(project));
  return same.some((p) => exactly(dirname(p)) === folder) ? LOOKS_SAME : `${name} in ${folder}`;
}

/** The most of the files' full paths, in characters, that one question shows: never cut, as a yes
    covers exactly what was shown. The same for an export. */
const MAX_ASKED = 4000;

/** What an import does, as the end of "wants to", with every path in full. `place`: where a file
    outside the project is; null for one inside, named from the project's folder. `name`: the
    project's. Null when a path can't be shown as it is (`shownWhole`). */
function importOf(
  project: string,
  name: string,
  files: readonly { full: string; place: string | null }[],
  fonts: readonly StarterFont[],
  draft: boolean,
): string | null {
  const pathsOf = (all: readonly string[]) => {
    const shown = [...new Set(all)].map(shownWhole);
    const last = shown.pop() as string;
    return shown.length > 0 ? `${shown.join(", ")} and ${last}` : last;
  };
  const count = (all: readonly string[]) => {
    const n = new Set(all).size;
    return n === 1 ? "1 file" : `${n} files`;
  };
  const outside = files.flatMap((f) => (f.place === null ? [] : [f.place]));
  const inside = files.flatMap((f) => (f.place === null ? [relative(project, f.full)] : []));
  const into = `${name}${draft ? ", for a draft to review" : ""}`;
  const own = inside.length > 0 && `${count(inside)} in the project's folder`;
  if (![...outside, ...inside].every(shownWhole)) return null;
  const starters =
    fonts.length > 0 &&
    `add the starter font${fonts.length === 1 ? "" : "s"} ${pathsOf(fonts.map((f) => f.name))}`;
  const filesOf =
    outside.length === 0
      ? own && `use ${own} as assets of ${into}: ${pathsOf(inside)}`
      : `copy ${count(outside)} from outside the project into ${into}: ${pathsOf(outside)}${own ? `; and to use ${own}: ${pathsOf(inside)}` : ""}`;
  const wants = filesOf
    ? `${filesOf}${starters ? `; and to ${starters}` : ""}`
    : `${starters} to ${into}`;
  return wants.length > MAX_ASKED ? null : wants;
}

/** The refusal of an import that brought nothing in: the only reason there is, or all of them. */
function noneCameIn(refused: readonly RefusedFile[]) {
  const [first] = refused as [RefusedFile, ...RefusedFile[]];
  if (refused.every((r) => r.refusal === first.refusal))
    return { field: "files", ...first.refusal };
  return {
    code: "import.none",
    message: say`None of the ${refused.length} \`files\` could be imported: the list says what to change.`,
    field: "files",
    fix: say`Nothing was added. Correct what the list says of each file, then call again.`,
    reasons: refused.map(whyNot),
  };
}
const whyNot = ({ file, refusal }: RefusedFile) =>
  say`${quotePath(file, 200)}, ${dotted(refusal.code)}: ${refusal.message}`;

/** `turn`: the call's place among the edits, when it is one. */
export function powersOf(
  projects: readonly string[],
  renderHost: () => Promise<PowerHost>,
  seen: SeenProjects,
  /** `fonts`: where the starter fonts are (serveMcp always gives it). */
  profile: Profile & { diagnostics?: Pick<Diagnostics, "log">; fonts?: ResourceFolder },
  platform: NodeJS.Platform = process.platform,
) {
  const made: Made = new Map();
  const server = randomUUID();
  /** A request's id in History: this server's own, and in the form a note takes, whatever the
      agent called it. */
  const requestOf = (id: string) =>
    createHash("sha256").update(`${server} ${id}`).digest("hex").slice(0, 32);
  /** A request's draft (#401) outlasts the server: a restart must find it, or the request's next
      edit would go into the project. So no mark of this server: two servers of one agent that
      give the same id share its draft, which only the creator accepts. Agents stay apart. */
  const draftIdOf = (id: string) =>
    createHash("sha256").update(`draft ${id}`).digest("hex").slice(0, 32);
  const refused = (r: Refusal): Extract<ApplyResult, { ok: false }> => ({
    ok: false,
    refusal: { index: null, type: null, at: "", ...r },
  });
  /** The requests of this server that edited a project directly, which keep that mode (#401). */
  const direct = new Set<string>();
  const directKey = (project: string, agent: string, id: string) =>
    JSON.stringify([project, agent, id]);
  /** The draft of the request `id` (`draftIdOf`), null when it has none. An unreadable
      draft is never taken for none. */
  const draftOf = async (project: string, agent: string, id: string | undefined) => {
    if (id === undefined) return null;
    try {
      return await readDraft(project, { agent, id });
    } catch (e) {
      if (e instanceof DraftError) return draftRefusal(e.code);
      throw e;
    }
  };
  /** How the request `id` runs, with its draft's version; a refusal when that can't be told. */
  const modeOf = async (
    project: string,
    agent: string,
    id: string | undefined,
    asked: WorkMode | undefined,
  ): Promise<{ mode: WorkMode; revision: string | null } | (Refusal & { fix?: Sentence })> => {
    const saved = await draftOf(project, agent, id);
    if (saved && "code" in saved) return saved;
    const bound =
      saved !== null
        ? "draft"
        : id !== undefined && direct.has(directKey(project, agent, id))
          ? "direct"
          : undefined;
    const stored = await storedUserSettings(profile.userDataDir);
    const decided = workModeOf({
      ...(asked ? { asked } : {}),
      stored,
      ...(bound ? { bound } : {}),
    });
    if ("code" in decided) return decided;
    return { mode: decided.mode, revision: saved?.revision ?? null };
  };
  /** What a read for `request` looks at: the request's draft once it has one, else the project,
      where a draft would start (#401). The mode itself is the edit's to decide (`modeOf`). */
  const view = async (
    agent: `agent:${string}`,
    dir: string,
    request: string | undefined,
  ): Promise<ReadView | (Refusal & { fix?: Sentence })> => {
    if (request === undefined) return { draft: null };
    const project = await resolveProject(projects, dir);
    if (typeof project !== "string") return project;
    const key = { agent: agentOf(agent) as string, id: draftIdOf(request) };
    try {
      const draft = await readViewOf(project, key);
      return { draft: draft && { key, ...draft } };
    } catch (e) {
      if (e instanceof DraftError) return draftRefusal(e.code);
      throw e;
    }
  };
  const forAgent = (
    agent: `agent:${string}`,
    { categories, allowed, signal, setting: own, without }: Asked,
    turn?: Turn,
  ): Powers => ({
    async editing(dir, given, operations, { readId, label, dryRun, request, mode }) {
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
      const drafted = request === undefined ? undefined : draftIdOf(request);
      const decided = await modeOf(project, own.agent, drafted, mode);
      if (isRefusal(decided)) return refused(decided);
      if (decided.mode === "draft" && drafted === undefined) return refused(NO_REQUEST_ID);
      if (decided.mode === "draft") {
        const key = { agent: own.agent, id: drafted as string };
        const reads = seen.of(project);
        const noRead = await reads.draftReadRefusal(
          readId,
          key,
          decided.revision,
          calls,
          operations,
        );
        if (noRead) return refused(noRead);
        const viewOf = (ctx: typeof operations) =>
          readDraftView(project, key, decided.revision, ctx);
        // the last refusal the settings gave while the draft was saved
        let no: Refusal | null = null;
        let nothing: Drafted | undefined;
        try {
          const view = await viewOf(operations);
          const action: Action = dryRun
            ? {}
            : {
                ask: async () => {
                  // ids of its own: the stage's are left for the stage
                  const ctx = { ...operations, newId: createOperationContext().newId };
                  const preview = await (await viewOf(ctx)).stage(calls, {
                    allowed: async () => true,
                    dryRun: true,
                  });
                  if ("problem" in preview) return preview.refusal;
                  const changes = { before: view.doc, after: preview.doc };
                  if (!preview.wouldWrite) {
                    nothing = {
                      ok: true,
                      written: false,
                      draft: decided.revision,
                      result: preview.result,
                      wouldWrite: false,
                    };
                    return NOTHING;
                  }
                  const name = projectNamed(project, projects);
                  if (typeof name !== "string") return name;
                  return {
                    wants: `prepare a draft to ${changesOf(changes, operations.components)} in ${name}`,
                    exact: {
                      project,
                      mode: "draft",
                      draft: decided.revision,
                      revision: view.projectRevision,
                      calls,
                      ...own,
                    },
                  };
                },
              };
          const first = await allowed(action);
          if (first) return nothing ?? refused(first);
          const r = await view.stage(calls, {
            ...(dryRun === undefined ? {} : { dryRun }),
            // it may have waited for another write since
            allowed: async () => {
              const still = await resolveProject(projects, project);
              no = typeof still === "string" ? await allowed(action) : still;
              return no === null;
            },
          });
          if ("problem" in r) return refused(r.refusal);
          const revision = dryRun ? null : r.revision;
          // its own edit is seen: the read goes on in the draft
          if (readId !== undefined && revision !== null) reads.draftSeen(readId, key, revision);
          const { result, wouldWrite } = r;
          return { ok: true, written: false, draft: revision, result, wouldWrite };
        } catch (e) {
          if (!(e instanceof DraftError)) throw e;
          return refused((e.code === "denied" && no) || draftRefusal(e.code));
        }
      }
      // the version a question was about: the write must find the same one
      let about: string | undefined;
      // the question is worked out with the write's own check, so none is put about an edit that
      // the write would refuse
      const r = await seen.of(project).edit(readId, calls, operations, async (check) => {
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
                const name = projectNamed(project, projects);
                if (typeof name !== "string") return name;
                about = hashOf(plan.bytes);
                return {
                  wants: `${changesOf(plan.docs, operations.components)} in ${name}`,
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
            return no ?? (about !== undefined && about !== hashOf(bytes) ? OUTDATED : null);
          },
        });
      });
      if (r.ok && r.written && drafted) direct.add(directKey(project, own.agent, drafted));
      return r;
    },
    async importing(dir, files, { request, fonts: names = [], mode, onProgress }) {
      await turn?.wait(signal);
      const project = await resolveProject(projects, dir);
      if (typeof project !== "string") return project;
      const own = { agent: agentOf(agent) as string, request: requestOf(request) };
      const key = { agent: own.agent, id: draftIdOf(request) };
      const decided = await modeOf(project, own.agent, key.id, mode);
      if (isRefusal(decided)) return decided;
      const inDraft = decided.mode === "draft";
      const seenAs = await view(agent, project, request);
      if (isRefusal(seenAs)) return seenAs;

      const { given, refused } = await namedFiles(project, files, (file) =>
        categories.includes("outsideFiles") ? null : (without ?? outsideRefusal(file, "files")),
      );
      const fonts = starterFonts(names);
      if (given.length === 0 && fonts.length === 0) return noneCameIn(refused);

      // one for the reading and the write, so that one yes covers both
      const action: Action = {
        ask: async () => {
          const name = projectNamed(project, projects);
          if (typeof name !== "string") return name;
          const wants = importOf(project, name, given, fonts, inDraft);
          if (wants === null) return CANT_SHOW;
          return { wants, exact: { project, mode: decided.mode, given, fonts, ...own } };
        },
      };
      const first = await allowed(action);
      if (first) return first;
      const still = async () => {
        const now = await resolveProject(projects, project);
        return typeof now === "string" ? allowed(action) : now;
      };

      const r = await bringIn({
        project,
        given,
        fonts,
        folderOf: (resource) => {
          if (!profile.fonts) throw new Error("the powers were not told where the fonts are");
          return profile.fonts(resource);
        },
        signal,
        still,
        ...(onProgress ? { progress: onProgress } : {}),
        ...(inDraft ? { draft: { key, revision: seenAs.draft?.revision ?? null } } : {}),
        write: (calls) =>
          seen.of(project).adding((check) =>
            applyCalls(project, calls, createOperationContext(), {}, signal, {
              ...own,
              seen: check,
              allowed: still,
            }),
          ),
      });
      refused.push(...r.refused);
      if (r.ok) {
        const { files, saved, draft } = r;
        if (saved) direct.add(directKey(project, own.agent, key.id));
        return { files, refused, saved, ...(draft ? { draft } : {}) };
      }
      if (!r.whole) return noneCameIn(refused);
      return { ...r.refusal, ...(refused.length > 0 ? { reasons: refused.map(whyNot) } : {}) };
    },
    async exporting(dir, outFile, { overwrite = false, onProgress, compareFrames, range }) {
      type Target = { loaded: LoadedProject; file: string; as: "new" | "replace" };
      const paths = platform === "win32" ? path.win32 : path.posix;
      let frames: number[] | undefined;
      let part: { first: number; last: number } | undefined;
      const lengthOf = ({ json, componentCode: code, problems }: LoadedProject) => {
        // it would only fail after the answer; the render window draws nothing without these either
        const valid = validateProject(json, BUILTIN_COMPONENTS, BUILTIN_MODIFIERS);
        if (code === null || valid.project === null) {
          const why = errorsOf([...(valid.project ? [] : valid.problems), ...problems]);
          return blocked(why.length > 0 ? why : [say`It has errors.`]);
        }
        return projectLength(valid.project) || NOTHING_TO_EXPORT;
      };
      const wanted = (project: string, { loaded, file, as }: Target, outside: boolean) => {
        const { bytes, componentCode: code } = loaded;
        // the folder by itself, so that no long name hides it
        const shown = (
          outside ? [paths.basename(file), paths.dirname(file)] : [relative(project, file)]
        ).map(shownWhole);
        if (shown.includes(null)) return CANT_SHOW_OUT;
        if (!frames && !part) {
          const length = lengthOf(loaded);
          if (typeof length !== "number") return length;
        }
        const over = as === "replace" ? " and replace the video this server made there" : "";
        const where = outside
          ? `${shown.join(" in ")}, a folder outside the project${over && ","}`
          : shown.join("");
        const compare = frames
          ? ` and compare frame${frames.length === 1 ? "" : "s"} ${frames.join(", ")}`
          : "";
        const some = part ? `${span(part.first, part.last)} of ` : "";
        const name = projectNamed(project, projects);
        if (typeof name !== "string") return name;
        const wants = `export ${some}${name} to ${where}${over}${compare}`;
        if (wants.length > MAX_ASKED) return CANT_SHOW_OUT;
        return {
          wants,
          exact: {
            project,
            revision: bytes && hashOf(bytes),
            code,
            file,
            as,
            overwrite,
            frames,
            part,
          },
        };
      };
      /** The question, or why the export can't start: nobody is asked about one that can't. */
      const question = async (project: string, target: Target, outside: boolean) => {
        const what = wanted(project, target, outside);
        if (isRefusal(what)) return what;
        try {
          // the drive outside the project isn't looked at before the yes: the export does it then
          const file = outside ? undefined : target.file;
          await (await renderHost()).checkExport(target.loaded, file, part, signal);
          return what;
        } catch (error) {
          const no = failureOf(error);
          if (no) return no;
          throw error;
        }
      };
      // the same one at each look, so that one yes covers the last look too
      const action: Action = {};
      // the file outside the project that a question was about, as far as it was known then
      let asked: Target | undefined;
      /** The project and the file as they are now, and whether the call may still do this. */
      const look = async (): Promise<(Refusal & { fix?: Sentence }) | Target> => {
        const project = await resolveProject(projects, dir);
        if (typeof project !== "string") return project;
        const loaded = await loadProjectFolder(project, { limit: STALL_MS });
        const outside = categories.includes("outsideFiles");
        const { json } = loaded;
        // which files the project uses can't be told
        if (json === null)
          return {
            code: "export.blocked",
            message: say`project.json can't be read, so nothing can be exported.`,
            fix: say`Call check: it says what is wrong. Correct project.json, or tell the user. Then export again.`,
          };
        // The final file check can see a different timeline. Choose only from the one being exported.
        if ((compareFrames && !frames) || (range && !part)) {
          const length = lengthOf(loaded);
          if (typeof length !== "number") return length;
          const chosen = range ? exportRange(range, json) : null;
          if (isRefusal(chosen)) return chosen;
          part = chosen ?? undefined;
          const { first, last } = part ?? { first: 0, last: length - 1 };
          try {
            if (compareFrames) frames = exportFrames(compareFrames, { first, last });
          } catch {
            return {
              code: "export.badFrames",
              message: say`Give 1 to ${MAX_CELLS / 2} different frames from ${first} to ${last}${part ? ", the range exported" : ""}, in increasing order.`,
              field: "compare_frames",
              fix: say`Correct \`compare_frames\` or leave it out to export without a comparison.`,
            };
          }
        }
        const bad = badName(outFile, platform);
        if (bad) return bad;
        const out = await wayOut(project, outFile, { path: paths, readlink }).catch(
          asarRefused("out_file"),
        );
        if (isRefusal(out)) return out;
        if (out !== null) {
          if (!outside) return outsideRefusal(outFile, "out_file");
          // nobody looks there before the yes: on Windows a look alone can send the user's login to
          // another computer, and a refusal would tell the agent what is on the disk
          const as = overwrite && made.has(out) ? "replace" : "new";
          action.ask ??= async () => {
            asked = { loaded, file: out, as };
            return question(project, asked, true);
          };
          const no = await allowed(action);
          if (no) return no;
        }
        const target = await exportFile(project, outFile, {
          outside: out !== null,
          overwrite,
          made,
          json,
        }).catch(asarRefused("out_file"));
        if (isRefusal(target)) return target;
        if (
          asked &&
          (target.file !== asked.file || (target.as === "replace" && asked.as === "new"))
        )
          return notAsAsked(outFile, target.file);
        const now = { loaded, ...target };
        action.ask ??= async () => question(project, now, false);
        return (await allowed(action)) ?? now;
      };
      const first = await look();
      if (isRefusal(first)) return first;
      const host = await renderHost();
      const { loaded, file } = first;
      try {
        if (first.as === "replace") await dropOwnSecondName(made, file);
        const r = await host.exportMp4(
          loaded,
          file,
          onProgress,
          signal,
          async () => {
            const last = await look();
            if (isRefusal(last)) throw new NotAllowed(last);
            if (last.file !== file) throw new Error(`cannot write ${file}: its folder was moved`);
            // a new file was asked for and allowed: one put there since is never replaced.
            // shortcut: a change to this server's own video between this and the rename is lost
            return first.as === "new" ? "new" : last.as;
          },
          frames,
          part,
        );
        const { json, bytes } = loaded;
        const { fps = 30 } = (json as { settings?: { fps?: number } }).settings ?? {};
        let comparisonId: string | null = null;
        const full = r.full ?? { why: "lost" as const, again: frames ?? [] };
        // before any wait: the host no longer counts the pairs once it gave them back
        if (r.comparison && frames && bytes) {
          const unkept = (error: string) =>
            profile.diagnostics?.log("warn", "export comparison not kept", { error });
          try {
            comparisonId = seen.keepComparison(loaded.dir, {
              png: r.comparison,
              frames,
              ...(part ? { range: part } : {}),
              fps,
              projectRevision: revisionOf(bytes),
              componentCode: inputsOf(loaded).code,
              clipErrors: r.clipErrors.length,
              // as many as the export's answer lists
              problems: r.problems.filter((p) => p.severity !== "suggestion").length,
              full,
              loaded: { ...loaded, assetFiles: new Map() },
            });
            if (!comparisonId) unkept(`too large: ${r.comparison.byteLength} bytes`);
          } catch (error) {
            // The video is already saved even if its picture couldn't be kept.
            unkept(String(error));
          }
        }
        await noteMade(made, file);
        return {
          seconds: (part ? part.last - part.first + 1 : projectLength(json)) / fps,
          ...(part ? { range: part } : {}),
          warnings: checkWarnings(r),
          sound: soundFacts(r.sound),
          problems: r.problems,
          clipErrors: r.clipErrors,
          ...(r.video ? { video: r.video } : {}),
          ...(r.unlikeFrames !== undefined ? { unlikeFrames: r.unlikeFrames } : {}),
          ...(frames
            ? {
                comparisonId,
                compareAgain: r.compareAgain ?? false,
                ...("why" in full ? { noFull: full } : {}),
              }
            : {}),
        };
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
          const projectName =
            typeof project === "string" ? projectNamed(project, projects) : undefined;
          if (typeof projectName === "object") return { ok: false, refusal: projectName };
          const says = await questionAbout({
            def,
            was: was.value,
            change,
            lost,
            ...(typeof project === "string" && projectName !== undefined
              ? { project, projectName }
              : {}),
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
      // a draft holds operations on the project only (#401)
      const scoped = request === undefined ? undefined : draftIdOf(request);
      const decided = await modeOf(project, agentOf(agent) as string, scoped, undefined);
      if (isRefusal(decided)) return decided;
      if (decided.mode === "draft") return SETTING_NOT_IN_DRAFT;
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
      if (!r.ok) return r.refusal;
      const written = done as SettingWritten;
      const note =
        "This setting uses project.json only. Kinetic didn't check component code or asset files.";
      return { ...written, note: written.note ? `${written.note} ${note}` : note };
    },
  });
  return Object.assign(forAgent, { view });
}
