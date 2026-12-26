/**
 * The CLI (`kinetic <command>`, or `npm run cli -- <command>` in the repository): runs inside Electron's main process, see index.ts.
 * Commands, options, usage text and exit codes come from the table in cli-commands.ts.
 *
 * Expected failures (usage errors, project problems, an unwritable output file) are reported and
 * exit 1 or 2. Anything else is a crash: a crash report is written and the exit code is 70.
 */
import { readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BUILTIN_COMPONENTS,
  BUILTIN_MODIFIERS,
  type ClipError,
  FIT_TO_CLIPS,
  fileNamed,
  joined,
  jsonOf,
  listed,
  named,
  noHiddenBreaks,
  oneLine,
  projectLength,
  quoted,
  renamed,
  type Sentence,
  say,
} from "@kinetic/engine";
import {
  createOperationContext,
  hasErrors,
  isRefusal,
  markMuted,
  type OperationCall,
  type Problem,
  type Project,
  type Refusal,
  validateProject,
  zoneText,
} from "@kinetic/project";
import { app } from "electron";
import { type Diagnostics, diagnosticsDir } from "../diagnostics/index.js";
import {
  type AccessRefusal,
  type AgentAccessCategory,
  agentAccess,
} from "../shared/agent-access.js";
import { AGENT_NAME, AGENT_NAME_RULE, agentBy, DEFAULT_AGENT } from "../shared/change-by.js";
import { CodedError } from "../shared/coded-error.js";
import { ipcMessage } from "../shared/project-error.js";
import { coreSettings } from "../shared/settings/core.js";
import type { SoundCheck } from "../shared/sound-check.js";
import { STARTER_FONTS } from "../shared/starter-fonts.js";
import { propInfoLine } from "../worker/describe-components.js";
import { storedUserSettings } from "./agent-access.js";
import { DraftError, draftRefusal, readDraft } from "./agent-drafts.js";
import { NO_REQUEST, workModeOf } from "./agent-work-mode.js";
import { appResourceFolder } from "./app-resources.js";
import {
  type ApplyRefusal,
  type ApplyResult,
  applyCalls,
  formatApplied,
  formatRefusal,
  readBatch,
} from "./cli-apply.js";
import {
  commandHelp,
  EXIT,
  findCommand,
  formatProblems,
  parseArgs,
  usageText,
} from "./cli-commands.js";
import { importJson, importText, runImport } from "./cli-import.js";
import { runSettings } from "./cli-settings.js";
import { soundText } from "./cli-sound.js";
import { readDraftView, readViewOf } from "./draft-view.js";
import {
  checkWarnings,
  ExportRefusedError,
  SOUNDS_STOPPED,
  STALL_MS,
  soundFacts,
  soundLine,
} from "./export-checks.js";
import { CannotWriteError } from "./export-partial.js";
import { KeptHost } from "./kept-host.js";
import { userPath } from "./launch-args.js";
import { listLocales, localesDirFor } from "./locales.js";
import { exportRange } from "./mcp/export-file.js";
import { frictionReport, frictionText } from "./mcp/friction.js";
import { itemsOf, resolveItem } from "./mcp/items.js";
import { appNotInstalled, isOutside, ownSetupBlock, resolveProjects } from "./mcp/projects.js";
import { serveMcp } from "./mcp/server.js";
import { span } from "./mcp/tools/check.js";
import { draftText } from "./mcp/tools/find.js";
import { type Lesson, lessonOf } from "./mcp/tools/learn.js";
import { lookAt, input as lookInput } from "./mcp/tools/look.js";
import { framesWithValues, NOT_IN_VALUES, valuesAt } from "./mcp/values.js";
import { whyNotThrough, whyNotWrite } from "./output-guard.js";
import { type LoadedProject, loadProjectFolder } from "./project-folder.js";
import { NothingToExportError, RenderBlockedError, RenderHost } from "./render-host.js";
import { keepRevision, newReadId, revisionOf } from "./revisions.js";
import { unlessStopped } from "./unless-stopped.js";
import { AsarPathError, refuseAsarFile } from "./way-out.js";

type Options = Record<string, string | true>;

class UsageError extends Error {
  constructor(readonly said: Sentence) {
    super(said);
  }
}
/** An expected failure that is not a project problem (exit 1, no crash report). */
class CommandError extends UsageError {}

/** `text` and a line break, without the characters that could steer the terminal, and with no
    line breaks but the ones Kinetic writes: JSON and the project's text keep theirs escaped. */
function write(stream: NodeJS.WriteStream, text: string): Promise<void> {
  const line = `${noHiddenBreaks(text).replace(/[^\P{Cc}\n\t]/gu, "")}\n`;
  return new Promise((res) => {
    stream.write(line, () => res());
  });
}
/** Kinetic's own lines: the project's text is in them only quoted (the type sees to it). */
const out = (text: Sentence) => write(process.stdout, text);
const err = (text: Sentence) => write(process.stderr, text);
/** Escape the controls JSON leaves raw (DEL and C1) before the terminal filter drops them. */
const outJson = (v: unknown) =>
  write(
    process.stdout,
    JSON.stringify(v).replace(
      /\p{Cc}/gu,
      (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
    ),
  );
/** A text another module made for a person: a lesson, settings, help, a config block.
    shortcut: not typed as Kinetic's sentences yet; type them when those commands' words are. */
const outText = (text: string) => write(process.stdout, text);
const errText = (text: string) => write(process.stderr, text);

/** Kinetic's settings, with the languages this build has, as the app reads them. */
const settingsHere = async () =>
  coreSettings(await listLocales(localesDirFor(dirname(fileURLToPath(import.meta.url)), {})));

/** The project as far as it can be read without its components (for settings and clip lists). */
function structure(p: LoadedProject): Project | null {
  return p.json === null
    ? null
    : validateProject(p.json, BUILTIN_COMPONENTS, BUILTIN_MODIFIERS).project;
}

/** Signals that stop a command cleanly, and the exit code each gives (128 + its number). */
const STOP_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
type StopSignal = (typeof STOP_SIGNALS)[number];
const STOP_EXIT: Record<StopSignal, number> = {
  SIGINT: EXIT.interrupted,
  SIGTERM: EXIT.terminated,
  SIGHUP: EXIT.hangup,
};

/** Aborts at the first stop signal, until `end`. `by`: the signal that came. */
function untilStopped() {
  const ac = new AbortController();
  const stop = { signal: ac.signal, by: undefined as StopSignal | undefined, end: () => {} };
  const handlers = STOP_SIGNALS.map((sig) => {
    const on = () => {
      stop.by ??= sig;
      ac.abort();
    };
    process.on(sig, on);
    return [sig, on] as const;
  });
  stop.end = () => {
    for (const [sig, on] of handlers) process.off(sig, on);
  };
  return stop;
}

function exitFor(problems: Problem[], clipErrors: ClipError[] = []): number {
  return hasErrors(problems) || clipErrors.length > 0 ? EXIT.problems : EXIT.ok;
}

function formatClipErrors(errors: ClipError[]): Sentence {
  return joined(
    [
      say`Clips that failed to draw:`,
      ...errors.map(
        (e) =>
          say`  ${named(e.clipId)} (${named(e.component)}) at frame ${e.frame}: ${oneLine(e.message)} [${e.kind}]`,
      ),
    ],
    "\n",
  );
}

function summary(problems: Problem[]): Sentence {
  const count = (severity: Problem["severity"]) =>
    problems.filter((p) => p.severity === severity).length;
  const suggestions = count("suggestion");
  const n = (k: number, w: Problem["severity"]) => say`${k} ${w}${k === 1 ? "" : "s"}`;
  const base = say`${n(count("error"), "error")}, ${n(count("warning"), "warning")}`;
  return suggestions > 0 ? say`${base}, ${n(suggestions, "suggestion")}` : base;
}

/** A lesson for a person (a technique's files are someone else's): a project's names, title and
    summaries quoted, its body below them as the document it is. */
function lessonText({
  title,
  source,
  summary,
  note,
  body,
  files,
  topics,
  skipped,
}: Lesson): string {
  const own = (t: string, from: Lesson["source"]) => (from === "project" ? quoted(t) : t);
  const line = (t: NonNullable<Lesson["topics"]>[number]) =>
    t.source === "project"
      ? `${named(t.topic)}  ${quoted(t.summary)} (from the project)`
      : `${t.topic}  ${t.summary}`;
  const lines = [
    own(title, source),
    ...(summary ? [own(summary, source)] : []),
    ...(note ? ["", note] : []),
    ...(topics ? ["", ...topics.map(line)] : []),
    ...(body ? ["", body.trimEnd()] : []),
    ...(files?.length
      ? ["", "Files:", ...files.map((f) => `  ${fileNamed(f.file)} (${f.bytes} bytes)`)]
      : []),
    ...(skipped ? ["", "Skipped:", ...skipped.map((s) => `  ${named(s.folder)}: ${s.why}`)] : []),
  ];
  return lines.join("\n");
}

/** Prints problems and clip errors in human mode. */
async function report(problems: Problem[], clipErrors: ClipError[] = []): Promise<void> {
  if (problems.length > 0) await out(say`${formatProblems(problems)}\n${summary(problems)}`);
  if (clipErrors.length > 0) await out(formatClipErrors(clipErrors));
}

/** Stops when `outFile` would replace a file of the project. */
async function spareProject(loaded: LoadedProject, outFile: string): Promise<void> {
  const why = await whyNotWrite(outFile, loaded);
  if (why) throw new CommandError(why);
}

async function writePicture(loaded: LoadedProject, outFile: string, png: Uint8Array) {
  // again: drawing it took a while
  await spareProject(loaded, outFile);
  try {
    await writeFile(outFile, png);
  } catch (e) {
    throw new CommandError(say`cannot write ${quoted(outFile)}: ${quoted((e as Error).message)}`);
  }
}

/** Where a refusal that isn't one call's fault is. */
const NO_CALL = { index: null, type: null, at: "" } as const;

/** What the command line calls the names in the texts of the `look`, `find` and `export` tools. */
const SHEET_NAMES = {
  item: "--clip",
  out_file: "--out",
  values_at_frames: "--frames",
  frames: "--frames",
  from_frame: "--from",
  to_frame: "--to",
  every_frames: "--every",
  at: "--changes",
  crop: "--crop",
  safe_zone: "--safe-zone",
  clip_errors: "the clips that failed",
  check: "kinetic validate",
} as const;
const SHEET_FIELDS: Readonly<Record<string, string>> = SHEET_NAMES;
/** A text of a tool as the command line says it. */
const sheetText = (text: Sentence) => renamed(text, SHEET_NAMES);

/** A tool's refusal as the command line says it. */
const sheetRefusal = (refusal: Refusal & { fix?: Sentence }) => ({
  ...refusal,
  message: oneLine(sheetText(refusal.message)),
  ...(refusal.field ? { field: SHEET_FIELDS[refusal.field] ?? refusal.field } : {}),
  ...(refusal.fix ? { fix: sheetText(refusal.fix) } : {}),
});

/** An option's whole numbers: one, or `count` of them (0: any number) with commas between. */
function wholeNumbers(o: Options, name: string, count: number): number[] | undefined {
  const given = o[name];
  if (given === undefined) return undefined;
  const all = String(given).split(",");
  if (all.some((n) => !/^\d{1,15}$/.test(n)) || (count > 0 && all.length !== count))
    throw new UsageError(
      say`--${named(name)} must be ${count === 1 ? "a whole number" : say`${count > 0 ? say`${count} ` : ""}whole numbers with commas between them`}`,
    );
  return all.map(Number);
}

/** The most frames `inspect --clip` gives at once: all of them are in memory. */
const MAX_VALUE_FRAMES = 10_000;

/** The one JSON shape of a refused command, whoever refuses it. */
const refusedLine = (refusal: Refusal, problems: Problem[] = []) => ({
  type: "error",
  ok: false,
  problems,
  clipErrors: [],
  refused: { ...NO_CALL, ...refusal },
  error: refusal.message,
});

/** Who changes a project from the command line, and for which request (`apply`, `import`): without
    `--as` an agent all the same, as a command can't tell a person from one. */
function editorOf(o: Options): { agent: string; request?: string; draft: boolean } {
  const agent = typeof o.as === "string" ? o.as : DEFAULT_AGENT;
  if (agentBy(agent) === null) throw new UsageError(say`--as must be ${AGENT_NAME_RULE}`);
  const request = typeof o.request === "string" ? o.request : undefined;
  if (request !== undefined && !AGENT_NAME.test(request))
    throw new UsageError(say`--request must be ${AGENT_NAME_RULE}`);
  const draft = o.draft === true;
  if (draft && request === undefined) throw new UsageError(say`--draft needs --request`);
  return { agent, draft, ...(request === undefined ? {} : { request }) };
}

/** Why the user's settings don't let an agent run `command` with these options, or null when they
    do, or when no agent runs it. */
async function accessRefusal(
  command: string,
  pos: Record<string, string>,
  o: Options,
): Promise<AccessRefusal | null> {
  const outside = (dir: string, file: string) => isOutside(userPath(dir), userPath(file));
  const categories: AgentAccessCategory[] = [];
  for (const { category, onlyWith, when } of findCommand(command)?.access ?? [])
    if ((!onlyWith || o[onlyWith] !== undefined) && (!when || (await when(pos, o, outside))))
      categories.push(category);
  if (categories.length === 0) return null;
  const answer = agentAccess(categories, await storedUserSettings(app.getPath("userData")));
  return answer.access === "allowed" ? null : answer.refusal;
}

/** A refusal in the shape `apply` prints. */
const asApply = (r: Pick<ApplyRefusal, "code" | "message" | "fix">): ApplyRefusal => ({
  index: null,
  type: null,
  at: "",
  ...r,
});

/** The draft of `key` in `dir` (#401), null when it has none; a refusal when it can't be read,
    which is never taken for none. */
async function draftOf(dir: string, key: { agent: string; id: string } | undefined) {
  if (!key) return null;
  try {
    return await readDraft(dir, key);
  } catch (e) {
    if (e instanceof DraftError) return asApply(draftRefusal(e.code));
    throw e;
  }
}

class Cli {
  private readonly host = new KeptHost(() => RenderHost.start({ diagnostics: this.diag }));

  constructor(private readonly diag: Diagnostics) {}

  private renderHost(): Promise<RenderHost> {
    return this.host.get();
  }

  async close(): Promise<void> {
    await this.host.close();
  }

  /** Loads the folder and validates it in the render host. Blocked projects skip the host.
      `bytes`: a project.json in place of the folder's, such as a draft's. */
  private async inspectProject(dir: string, bytes?: Buffer) {
    const loaded = await loadProjectFolder(userPath(dir), bytes ? { bytes } : {});
    if (loaded.json === null || loaded.componentCode === null) {
      // the agents' list, as the render host gives it: a muted problem marked with its reason
      return { loaded, problems: markMuted(loaded.problems, loaded.json), components: {} };
    }
    try {
      const r = await (await this.renderHost()).inspect(loaded);
      return { loaded, ...r };
    } catch (e) {
      if (e instanceof RenderBlockedError) return { loaded, problems: e.problems, components: {} };
      throw e;
    }
  }

  async validate(pos: Record<string, string>, o: Options): Promise<number> {
    const dir = pos.dir as string;
    const { loaded, problems } = await this.inspectProject(dir);
    const code = exitFor(problems);
    // not problems, but why a clip may not show or sound: hidden, muted and locked tracks (#55)
    const toggled = trackStates(structure(loaded)?.tracks ?? []).filter(
      (t) => t.locked || t.hidden || t.muted,
    );
    if (o.json) {
      await outJson({
        ok: code === EXIT.ok,
        problems,
        clipErrors: [],
        tracks: toggled.map(({ id, name, kind, locked, hidden, muted }) => ({
          id,
          name,
          kind,
          locked,
          ...(kind === "visual" ? { hidden } : { muted }),
        })),
      });
      return code;
    }
    if (problems.length === 0) await out(say`${fileNamed(dir)}: no problems`);
    else await report(problems);
    for (const t of toggled) await out(say`note: ${trackStateLine(t)}`);
    return code;
  }

  /** What a clip is drawn with at frames (`inspect --clip`). */
  private async clipValues(dir: string, o: Options): Promise<number> {
    const listed = wholeNumbers(o, "frames", 0);
    const [from, to, every] = ["from", "to", "every"].map((n) => wholeNumbers(o, n, 1)?.[0]);
    if (listed && [from, to, every].some((n) => n !== undefined))
      throw new UsageError(say`give --frames or a range (--from, --to, --every), not both`);
    if (every === 0) throw new UsageError(say`--every must be at least 1`);
    if (from !== undefined && to !== undefined && from > to)
      throw new UsageError(say`--from (${from}) must not be after --to (${to})`);
    const { loaded, problems, components } = await this.inspectProject(dir);
    const project = structure(loaded);
    if (!project) return this.blocked(problems, o);

    const refuse = async (refusal: Refusal & { fix?: Sentence }) => {
      const { message, accepted, fix } = refusal;
      const near = (Array.isArray(accepted) ? accepted : []) as { id: string; where: string }[];
      const lines = [
        say`error: ${oneLine(message)}`,
        ...near.map((n) => say`  ${named(n.id)}  (${quoted(n.where)})`),
        ...(fix ? [oneLine(fix)] : []),
      ];
      // why no components loaded: a refusal alone can't say
      const why = Object.keys(components).length === 0 ? problems : [];
      if (o.json) await outJson(refusedLine(refusal, why));
      else {
        await err(joined(lines, "\n"));
        await report(why);
      }
      return EXIT.problems;
    };
    const atMost = (count: number) => {
      if (count > MAX_VALUE_FRAMES)
        throw new UsageError(
          say`that is ${count} frames, and at most ${MAX_VALUE_FRAMES} fit: give fewer, or a range with --every`,
        );
    };
    const clips = itemsOf(project).filter((i) => i.kind === "clip");
    const clip = resolveItem(clips, String(o.clip), "--clip");
    if (isRefusal(clip))
      return refuse(
        clip.code === "item.notFound"
          ? {
              ...clip,
              message: say`No clip has the id or exact name ${quoted(o.clip)}. Use one that inspect lists.`,
              fix: say`\`kinetic inspect <dir>\` without --clip lists every clip.`,
            }
          : clip,
      );
    const range = framesWithValues(project, clip);
    if ("code" in range) return refuse(sheetRefusal(range));
    const [first, last, step] = [from ?? range.first, to ?? range.last, every ?? 1];
    const chosen = listed && [...new Set(listed)];
    atMost(chosen?.length ?? 0);
    // the ends first: a step may skip one that is outside
    const ends = valuesAt(project, components, clip, chosen ?? [first, last]);
    if (isRefusal(ends)) return refuse(sheetRefusal(ends));
    const count = chosen ? 0 : Math.floor((last - first) / step) + 1;
    atMost(count);
    const stepped = Array.from({ length: count }, (_, i) => first + i * step);
    const values = chosen ? ends : valuesAt(project, components, clip, stepped);
    if (isRefusal(values)) return refuse(sheetRefusal(values));
    const code = exitFor(problems);
    if (o.json) {
      const told = { clip: clip.short, frames: values, note: NOT_IN_VALUES };
      await outJson({ ok: code === EXIT.ok, problems, clipErrors: [], ...told });
      return code;
    }
    const why = clip.short.not_on_screen as string[] | undefined;
    if (why) await out(say`note: it isn't on screen: ${joined(why.map(quoted), ", ")}`);
    for (const { at_frame, ...rest } of values) await out(say`frame ${at_frame}: ${jsonOf(rest)}`);
    await out(say`note: ${NOT_IN_VALUES}`);
    await report(problems);
    return code;
  }

  async inspect(pos: Record<string, string>, o: Options): Promise<number> {
    const dir = pos.dir as string;
    if (o.clip !== undefined) return this.clipValues(dir, o);
    const alone = ["frames", "from", "to", "every"].find((n) => o[n] !== undefined);
    if (alone) throw new UsageError(say`--${named(alone)} needs --clip`);
    const readAt = Date.now();
    const request = typeof o.request === "string" ? o.request : undefined;
    if (request !== undefined && !AGENT_NAME.test(request))
      throw new UsageError(say`--request must be ${AGENT_NAME_RULE}`);
    const agent = typeof o.as === "string" ? o.as : DEFAULT_AGENT;
    if (agentBy(agent) === null) throw new UsageError(say`--as must be ${AGENT_NAME_RULE}`);
    // a request's draft once it has one (#401), with the draft's own version as its revision
    let draft: Awaited<ReturnType<typeof readViewOf>> = null;
    try {
      draft =
        request === undefined ? null : await readViewOf(userPath(dir), { agent, id: request });
    } catch (e) {
      if (!(e instanceof DraftError)) throw e;
      const { message, fix } = draftRefusal(e.code);
      throw new CommandError(say`${message} ${fix}`);
    }
    const { loaded, problems, components } = await this.inspectProject(dir, draft?.bytes);
    const project = structure(loaded);
    const fps = project?.settings.fps ?? 30;
    const sec = (f: number) => Math.round((f / fps) * 1000) / 1000;
    const tracks = (project?.tracks ?? []).map((t) => ({
      id: t.id,
      name: t.name,
      kind: t.kind,
      // the header toggles (#55): a locked track's clips refuse every change; a hidden track
      // draws nothing and a muted one sounds nothing, in the Preview and the export
      locked: t.locked === true,
      ...(t.kind === "visual" ? { hidden: t.hidden === true } : { muted: t.muted === true }),
      clips: t.clips.map((c) => ({
        id: c.id,
        ...("component" in c ? { component: c.component } : { asset: c.asset }),
        from: c.from,
        to: c.from + c.duration,
        duration: c.duration,
        fromSeconds: sec(c.from),
        toSeconds: sec(c.from + c.duration),
      })),
    }));
    const code = exitFor(problems);
    // the length as everything else reads it (#273): "fit" follows the clips
    const length = project ? projectLength(project) : null;
    // the revision read, kept for a later write to be checked against (#248); one that can't be
    // kept is still printed: a write based on it is then refused, never let through unchecked.
    // With an id of this read's own: another read of the same bytes is another read (#399),
    // begun before the bytes were read
    const bytes = loaded.bytes;
    const revision = draft
      ? draft.revision
      : bytes
        ? newReadId(await keepRevision(loaded.dir, bytes).catch(() => revisionOf(bytes)), readAt)
        : null;
    if (o.json) {
      await outJson({
        ok: code === EXIT.ok,
        problems,
        clipErrors: [],
        settings: project?.settings ?? null,
        length,
        revision,
        tracks,
        components,
        ...(draft ? { note: draftText(draft) } : {}),
      });
      return code;
    }
    const lines: Sentence[] = [];
    if (revision) lines.push(say`Revision: ${named(revision)}`);
    if (draft) lines.push(say`note: ${draftText(draft)}`);
    if (project) {
      const s = project.settings;
      lines.push(
        say`${fileNamed(dir)}: ${s.width}x${s.height}, ${s.fps} fps, ${length ?? 0} frames (${sec(length ?? 0)} s${s.durationFrames === FIT_TO_CLIPS ? ", matching the final clip" : ""}), background ${quoted(s.background)}`,
        say``,
        say`Tracks (clip frames: from-to, to is exclusive):`,
      );
      for (const t of tracks) {
        const states = listed(
          [
            t.kind,
            ...(t.locked ? (["locked"] as const) : []),
            ...("hidden" in t && t.hidden ? (["hidden"] as const) : []),
            ...("muted" in t && t.muted ? (["muted"] as const) : []),
          ],
          ", ",
        );
        lines.push(say`  ${named(t.id)} ${quoted(t.name)} (${states})`);
        for (const c of t.clips) {
          const what = "component" in c ? say`${named(c.component)}` : say`audio ${named(c.asset)}`;
          lines.push(
            say`    ${named(c.id)}  ${what}  ${c.from}-${c.to}  (${c.fromSeconds}-${c.toSeconds} s)`,
          );
        }
      }
    }
    const used = new Set(
      tracks.flatMap((t) => t.clips.map((c) => ("component" in c ? c.component : ""))),
    );
    const names = Object.keys(components).sort(
      (a, b) =>
        Number(components[b]?.source === "project") - Number(components[a]?.source === "project") ||
        a.localeCompare(b),
    );
    if (names.length > 0) lines.push(say``, say`Components:`);
    for (const name of names) {
      const c = components[name];
      if (!c) continue;
      lines.push(say`  ${named(name)} (${c.source}${used.has(name) ? ", used" : ""})`);
      for (const [prop, d] of Object.entries(c.props))
        lines.push(say`    ${propInfoLine(prop, d)}`);
    }
    await out(joined(lines.map(oneLine), "\n"));
    await report(problems);
    return code;
  }

  async renderFrame(pos: Record<string, string>, o: Options): Promise<number> {
    const frameText = o.frame as string;
    if (!/^\d+$/.test(frameText)) throw new UsageError(say`--frame must be a whole number`);
    const frame = Number(frameText);
    const outFile = userPath(o.out as string);
    const loaded = await loadProjectFolder(userPath(pos.dir as string));
    const shape = structure(loaded);
    // a project of length 0 still has frame 0: its background
    const last = shape ? Math.max(projectLength(shape), 1) - 1 : undefined;
    if (last !== undefined && frame > last) {
      throw new UsageError(say`frame must be between 0 and ${last}`);
    }
    await spareProject(loaded, outFile);
    let r: { png: Uint8Array; problems: Problem[]; clipErrors: ClipError[] };
    try {
      r = await (await this.renderHost()).renderFrame(loaded, frame);
    } catch (e) {
      if (e instanceof RenderBlockedError) return this.blocked(e.problems, o);
      throw e;
    }
    await writePicture(loaded, outFile, r.png);
    const code = exitFor(r.problems, r.clipErrors);
    if (o.json) {
      await outJson({
        ok: code === EXIT.ok,
        problems: r.problems,
        clipErrors: r.clipErrors,
        frame,
        out: outFile,
      });
    } else {
      await out(say`Wrote ${fileNamed(outFile)} (frame ${frame})`);
      await report(r.problems, r.clipErrors);
    }
    return code;
  }

  async contactSheet(pos: Record<string, string>, o: Options): Promise<number> {
    const numbers = (name: string, count: number) => wholeNumbers(o, name, count);
    const [x, y, width, height] = numbers("crop", 4) ?? [];
    const given = lookInput.safeParse({
      frames: numbers("frames", 0),
      from_frame: numbers("from", 1)?.[0],
      to_frame: numbers("to", 1)?.[0],
      every_frames: numbers("every", 1)?.[0],
      at: o.changes ? "changes" : undefined,
      crop: x === undefined ? undefined : { x, y, width, height },
      safe_zone: o["safe-zone"],
    });
    if (!given.success) {
      const [issue] = given.error.issues;
      const option = String(issue?.path[0])
        .replace(/_(frame|frames)$/, "")
        .replace("_", "-");
      throw new UsageError(say`--${named(option)}: ${quoted(issue?.message ?? "")}`);
    }
    const outFile = userPath(o.out as string);
    const dir = userPath(pos.dir as string);
    const asar = await whyNotThrough(outFile, dir);
    if (asar) throw new CommandError(asar);
    if (!(await stat(dirname(outFile)).catch(() => null))?.isDirectory())
      throw new CommandError(say`cannot write ${fileNamed(outFile)}: its folder doesn't exist`);
    const loaded = await loadProjectFolder(dir);
    await spareProject(loaded, outFile);
    const seen = await lookAt(loaded, given.data, {
      renderer: () => this.renderHost(),
      signal: new AbortController().signal,
    });
    if (isRefusal(seen)) return this.refusedByTool(seen, o);
    await writePicture(loaded, outFile, seen.png);
    const { problems, clipErrors, told } = seen;
    const note = sheetText(told.note);
    const code = told.not_drawn_frames ? EXIT.problems : exitFor(problems, clipErrors);
    if (o.json) {
      const { clip_errors: _, ...rest } = told;
      await outJson({ ok: code === EXIT.ok, problems, clipErrors, out: outFile, ...rest, note });
      return code;
    }
    const frames = joined(
      told.frames.map((f) => say`${f.at_frame}`),
      ", ",
    );
    await out(say`Wrote ${fileNamed(outFile)} (frames ${frames})`);
    await out(oneLine(note));
    for (const c of told.outside_safe_zone ?? [])
      await out(
        say`note: ${quoted(c.clip.name)} is outside the safe zone at frames ${joined(c.at_frames.map(named), ", ")}: ${joined(c.covered_by.map(quoted), ", ")}`,
      );
    await report(problems, clipErrors);
    return code;
  }

  async measureSound(pos: Record<string, string>, o: Options): Promise<number> {
    const stop = untilStopped();
    let check: SoundCheck;
    try {
      const loaded = await unlessStopped(
        loadProjectFolder(userPath(pos.dir as string), { limit: STALL_MS }),
        stop.signal,
      );
      const host = await unlessStopped(this.renderHost(), stop.signal);
      let shown = false;
      const onProgress = (done: number, total: number) => {
        if (o.json || !process.stdout.isTTY || !total) return;
        shown = true;
        process.stdout.write(`\rMeasuring sound ${Math.floor((done / total) * 100)}%`);
      };
      const result = await host
        .measureSound(loaded, { signal: stop.signal, onProgress })
        .finally(() => (shown ? out(say``) : undefined));
      stop.signal.throwIfAborted();
      check = result.check;
    } catch (e) {
      if (stop.by && e instanceof Error && e.name === "AbortError")
        return fail(o.json === true, say`measure-sound stopped by ${stop.by}`, STOP_EXIT[stop.by]);
      if (e instanceof RenderBlockedError)
        return this.blocked(e.problems, o, {}, say`The sound can't be measured.`);
      throw e;
    } finally {
      stop.end();
    }
    await (o.json ? outJson(check) : out(soundText(check)));
    return EXIT.ok;
  }

  async export(pos: Record<string, string>, o: Options): Promise<number> {
    if (typeof o.as === "string" && agentBy(o.as) === null)
      throw new UsageError(say`--as must be ${AGENT_NAME_RULE}`);
    const [from_frame, to_frame] = ["from", "to"].map((n) => wholeNumbers(o, n, 1)?.[0]);
    const outFile = userPath(o.out as string);
    const loaded = await loadProjectFolder(userPath(pos.dir as string), { limit: STALL_MS });
    const shape = structure(loaded);
    // a project that can't be exported at all is refused for that, by exportMp4
    const range =
      shape && projectLength(shape) ? exportRange({ from_frame, to_frame }, shape) : null;
    if (isRefusal(range)) return this.refusedByTool(range, o);
    const tty = !o.json && process.stdout.isTTY === true;
    const started = Date.now();
    // Ctrl+C, a kill or a closed terminal (SIGHUP; on Windows, closing the console window)
    // stops the export: exportMp4 then removes <out>.partial (only if it is still its own).
    const stop = untilStopped();
    let r: { problems: Problem[]; clipErrors: ClipError[] } & Parameters<typeof checkWarnings>[0];
    try {
      r = await (await this.renderHost()).exportMp4(
        loaded,
        outFile,
        (done, total) => {
          if (o.json) void outJson({ type: "progress", done, total });
          else if (tty) process.stdout.write(`\rRendering ${done}/${total}`);
        },
        stop.signal,
        undefined,
        undefined,
        range ?? undefined,
      );
    } catch (e) {
      if (tty) await out(say``);
      if (stop.by && e instanceof Error && e.name === "AbortError") {
        const message = say`export stopped by ${stop.by}; no file was written`;
        if (o.json) {
          await outJson({ type: "error", ok: false, problems: [], clipErrors: [], error: message });
        } else await err(message);
        return STOP_EXIT[stop.by];
      }
      if (e instanceof RenderBlockedError)
        return this.blocked(
          e.problems,
          o,
          { type: "error" },
          e.sounds ? SOUNDS_STOPPED : undefined,
        );
      if (e instanceof ExportRefusedError) return this.refusedByTool(e.refusal, o, true);
      if (e instanceof NothingToExportError || e instanceof CannotWriteError)
        throw new CommandError(e.said);
      throw e;
    } finally {
      stop.end();
    }
    if (tty) await out(say``);
    const renderSeconds = Math.round((Date.now() - started) / 100) / 10;
    const frames = range ? range.last - range.first + 1 : shape ? projectLength(shape) : 0;
    const seconds = shape ? frames / shape.settings.fps : null;
    const warnings = checkWarnings(r);
    const sound = soundFacts(r.sound);
    const code = exitFor(r.problems, r.clipErrors);
    if (o.json) {
      await outJson({
        type: "done",
        ok: code === EXIT.ok,
        problems: r.problems,
        clipErrors: r.clipErrors,
        warnings,
        sound,
        out: outFile,
        seconds,
        ...(range ? { fromFrame: range.first, toFrame: range.last } : {}),
        renderSeconds,
      });
    } else {
      await out(
        say`Wrote ${fileNamed(outFile)} (${seconds === null ? "?" : Math.round(seconds * 1000) / 1000} s of video) in ${renderSeconds} s`,
      );
      if (range)
        await out(
          say`It holds ${span(range.first, range.last)} of the project: frame 0 of the file is frame ${range.first}.`,
        );
      await out(soundLine(sound));
      for (const w of warnings) await out(say`warning: ${w}`);
      await report(r.problems, r.clipErrors);
    }
    return code;
  }

  /** Stages `calls` in `key`'s draft at `revision`: the project stays as it is. `base`, when
      given, must be that draft's version. A stage is one atomic save, so a signal never cuts it. */
  private async stage(
    dir: string,
    key: { agent: string; id: string },
    revision: string | null,
    calls: readonly OperationCall[],
    o: {
      dryRun: boolean;
      base: string | undefined;
      json: boolean;
      refused: (r: ApplyRefusal) => Promise<number>;
    },
  ): Promise<number> {
    if (o.base !== undefined && revision !== null && o.base !== revision)
      return o.refused(
        asApply({
          code: "read.draftChanged",
          message: say`This request's draft changed after the read that gave --base.`,
          fix: say`Read it again with kinetic inspect --request, and give its revision as --base.`,
        }),
      );
    const { loaded } = await this.inspectProject(dir);
    const ctx = createOperationContext(this.host.host?.componentTable(loaded.dir) ?? null);
    let r: Awaited<ReturnType<Awaited<ReturnType<typeof readDraftView>>["stage"]>>;
    try {
      r = await (await readDraftView(dir, key, revision, ctx)).stage(calls, {
        dryRun: o.dryRun,
        // the user's settings as they are when the draft is saved
        allowed: async () =>
          agentAccess(["editing"], await storedUserSettings(app.getPath("userData"))).access ===
          "allowed",
      });
    } catch (e) {
      if (e instanceof DraftError) return o.refused(asApply(draftRefusal(e.code)));
      throw e;
    }
    if ("problem" in r) return o.refused(r.refusal);
    const draft = o.dryRun ? null : r.revision;
    const note = o.dryRun
      ? say`Nothing was staged: this was a dry run.`
      : r.staged
        ? say`The project is unchanged: the batch is in this request's draft, which the user reviews in Kinetic: Edit > Review Agent Drafts.`
        : say`Nothing was staged: the draft already is as the batch asks.`;
    if (o.json)
      await outJson({
        ok: true,
        problems: [],
        clipErrors: [],
        written: false,
        ...(o.dryRun ? { dryRun: true, wouldWrite: r.wouldWrite } : {}),
        staged: r.staged,
        // the shared ChangeResult, as for a write
        ...r.result,
        draft,
        note,
      });
    else
      await out(
        joined(
          [
            note,
            ...r.result.warnings.map((w) => say`Warning: ${w}`),
            ...(draft ? [say`Draft: ${quoted(draft)}`] : []),
          ],
          "\n",
        ),
      );
    return EXIT.ok;
  }

  async import(pos: Record<string, string>, files: string[], o: Options): Promise<number> {
    const fonts =
      typeof o["starter-fonts"] === "string"
        ? o["starter-fonts"].split(",").flatMap((f) => f.trim() || [])
        : [];
    const names = STARTER_FONTS.map((f) => f.name);
    const other = fonts.find((f) => !names.includes(f));
    if (other !== undefined)
      throw new UsageError(
        say`import: Kinetic has no starter font ${quoted(other)}. It has ${joined(names.map(quoted), ", ")}.`,
      );
    if (files.length === 0 && fonts.length === 0)
      throw new UsageError(say`import: missing <file> or --starter-fonts <names>`);
    const editor = editorOf(o);
    const tty = !o.json && process.stdout.isTTY === true;
    let shown = false;
    const stop = untilStopped();
    let r: Awaited<ReturnType<typeof runImport>>;
    try {
      r = await runImport(
        userPath(pos.dir as string),
        files.map((f) => userPath(f)),
        {
          ...editor,
          fonts,
          folderOf: appResourceFolder,
          stored: () => storedUserSettings(app.getPath("userData")),
          signal: stop.signal,
          progress: (done, total) => {
            if (!tty || total === 0) return;
            shown = true;
            process.stdout.write(`\rCopying ${Math.floor((done / total) * 100)}%`);
          },
        },
      );
    } finally {
      stop.end();
      if (shown) await out(say``);
    }
    if (stop.by) {
      const added = r.ok && r.files.some((f) => !f.already);
      const message = say`import stopped by ${stop.by}; ${added ? "the files were already added" : "nothing was added"}`;
      if (o.json) await outJson({ ...importJson(r), ok: false, stopped: stop.by, error: message });
      else await err(message);
      return STOP_EXIT[stop.by];
    }
    if (o.json)
      await outJson(r.ok ? importJson(r) : { ...refusedLine(r.refusal), ...importJson(r) });
    else {
      const said = importText(r);
      if (said.done) await out(said.done);
      if (said.refused) await err(said.refused);
    }
    return r.ok && r.refused.length === 0 ? EXIT.ok : EXIT.problems;
  }

  async apply(pos: Record<string, string>, o: Options): Promise<number> {
    const { agent, request, draft } = editorOf(o);
    const dryRun = o["dry-run"] === true;
    const revision = typeof o.base === "string" ? o.base : undefined;
    const base = { problems: [], clipErrors: [] };
    let total = 0;
    const refused = async (refusal: ApplyRefusal) => {
      if (o.json) await outJson(refusedLine(refusal));
      else await err(formatRefusal(refusal, total));
      return EXIT.problems;
    };
    // how the request runs (#401): a draft asked for or already started, or the user's default;
    // decided before the batch is read
    const dir = userPath(pos.dir as string);
    const key = request === undefined ? undefined : { agent, id: request };
    const saved = await draftOf(dir, key);
    if (saved && "code" in saved) return refused(saved);
    const decided = workModeOf({
      ...(draft ? { asked: "draft" as const } : {}),
      stored: await storedUserSettings(app.getPath("userData")),
      ...(saved ? { bound: "draft" as const } : {}),
    });
    if ("code" in decided) return refused(asApply(decided));
    if (decided.mode === "draft" && !key) return refused(asApply(NO_REQUEST));
    const batchFile = userPath(pos.batch as string);
    let text: string;
    try {
      text = await readFile(batchFile, "utf8");
    } catch (e) {
      throw new CommandError(
        say`cannot read ${fileNamed(batchFile)}: ${quoted((e as Error).message)}`,
      );
    }
    const read = readBatch(text);
    total = "calls" in read ? read.calls.length : read.total;
    if ("refusal" in read) return refused(read.refusal);
    if (decided.mode === "draft" && key)
      return this.stage(dir, key, saved?.revision ?? null, read.calls, {
        dryRun,
        base: revision,
        json: o.json === true,
        refused,
      });
    // Ctrl+C, a kill or a closed terminal: never half a write. Before the write starts (also while
    // it waits for another Kinetic's) nothing is written; once it has, it ends (it is one atomic
    // rename, a moment), then the command stops
    // a wait for another Kinetic's write ends at once (`write-lock.ts`), writing nothing
    const stop = untilStopped();
    let r: ApplyResult | undefined;
    try {
      // the operations see the project's own components' props, as the app's do: from a load in
      // the render worker (none when they don't build: an operation that needs them says so)
      const { loaded } = await this.inspectProject(pos.dir as string);
      const table = this.host.host?.componentTable(loaded.dir) ?? null;
      if (!stop.by)
        r = await applyCalls(
          loaded.dir,
          read.calls,
          createOperationContext(table),
          {},
          stop.signal,
          {
            agent,
            dryRun,
            ...(read.label ? { label: read.label } : {}),
            ...(revision === undefined ? {} : { base: revision }),
            ...(request === undefined ? {} : { request }),
            // read before the components built: a save since is never written over unseen
            read: loaded.bytes,
          },
        ).catch((e: unknown) => {
          if (stop.signal.aborted && e === stop.signal.reason) return undefined; // nothing written
          throw e;
        });
    } finally {
      stop.end();
    }
    if (stop.by) {
      const written = r?.ok === true && r.written;
      const snapshot = r?.ok === true ? (r.snapshot ?? null) : null;
      const message = say`apply stopped by ${stop.by}; ${written ? "the batch was written whole" : "nothing was written"}`;
      // a write refused meanwhile says why too
      const refusal = r?.ok === false ? r.refusal : undefined;
      if (o.json)
        await outJson({
          ok: false,
          ...base,
          stopped: stop.by,
          written,
          snapshot,
          ...(refusal ? { refused: refusal } : {}),
          error: message,
        });
      else {
        if (refusal) await err(formatRefusal(refusal, total));
        await err(message);
      }
      return STOP_EXIT[stop.by];
    }
    if (!r) throw new Error("apply: no result");
    if (!r.ok) return refused(r.refusal);
    if (o.json)
      await outJson({
        ok: true,
        ...base,
        // before what reads as done
        written: r.written,
        ...(r.dryRun ? { dryRun: true, wouldWrite: r.wouldWrite === true } : {}),
        // the shared ChangeResult: applied, changed, created, verify, warnings
        ...r.result,
        ...(read.label ? { label: read.label } : {}),
        // where to restore from: the project as it was before this write (or why there is none)
        snapshot: r.snapshot ?? null,
        // the --base of a next write that builds on this one; null when it can't be one
        revision: r.revision,
      });
    else await out(formatApplied(join(pos.dir as string, "project.json"), total, r));
    return EXIT.ok;
  }

  async settings(pos: Record<string, string>, o: Options): Promise<number> {
    if (typeof o.as === "string" && agentBy(o.as) === null)
      throw new UsageError(say`--as must be ${AGENT_NAME_RULE}`);
    const r = await runSettings(pos, {
      userDataDir: app.getPath("userData"),
      settings: await settingsHere(),
      ...(typeof o.project === "string" ? { projectDir: userPath(o.project) } : {}),
      ...(typeof o.as === "string" ? { agent: o.as } : {}),
    });
    if (!r.ok) {
      await (o.json ? outJson(refusedLine(r.refusal)) : errText(r.text));
      return EXIT.problems;
    }
    await (o.json
      ? outJson({ ok: true, problems: [], clipErrors: [], ...r.json })
      : outText(r.text));
    return EXIT.ok;
  }

  async learn(pos: Record<string, string>, o: Options): Promise<number> {
    const given = typeof o.project === "string" ? [userPath(o.project)] : [];
    const [project = null] = await resolveProjects(given).catch((e: Error) => {
      throw new UsageError(say`learn: ${quoted(e.message)}`);
    });
    const r = await lessonOf(pos.topic === undefined ? {} : { topic: pos.topic }, project);
    if (isRefusal(r)) {
      const near = (r.accepted as string[] | undefined) ?? [];
      await (o.json
        ? outJson(refusedLine(r))
        : err(joined([r.message, ...near.map(quoted)].map(oneLine), "\n  ")));
      return EXIT.problems;
    }
    await (o.json
      ? outJson({ ok: true, problems: [], clipErrors: [], ...r })
      : outText(lessonText(r)));
    return EXIT.ok;
  }

  async mcp(folders: readonly string[], o: Options): Promise<number> {
    const unusable = (e: Error) => {
      const own = e instanceof CodedError && e.code === "appNotInstalled";
      throw new UsageError(say`mcp: ${own ? appNotInstalled : quoted(ipcMessage(e))}`);
    };
    const given = folders.map((f) => userPath(f));
    if (o.config) {
      await outText(await ownSetupBlock(given, o.dev ? ["--dev"] : []).catch(unusable));
      return EXIT.ok;
    }
    const projects = await resolveProjects(given).catch(unusable);
    const end = await serveMcp({
      projects,
      userDataDir: app.getPath("userData"),
      settings: await settingsHere(),
      diagnostics: this.diag,
      renderHost: () => this.renderHost(),
      fonts: appResourceFolder,
      stopSignals: STOP_SIGNALS,
      dev: o.dev === true,
    });
    if (end instanceof Error)
      throw new CommandError(say`mcp: the server ended: ${quoted(end.message)}`);
    return end ? STOP_EXIT[end as StopSignal] : EXIT.ok;
  }

  async friction(o: Options): Promise<number> {
    const versions = await frictionReport(app.getPath("userData")).catch((e: Error) => {
      throw new CommandError(say`friction: its log can't be read: ${quoted(e.message)}`);
    });
    await (o.json
      ? outJson({ ok: true, problems: [], clipErrors: [], versions })
      : outText(frictionText(versions)));
    return EXIT.ok;
  }

  async diagnostics(pos: Record<string, string>, o: Options): Promise<number> {
    const base = { ok: true, problems: [], clipErrors: [] };
    switch (pos.action) {
      case "path": {
        const path = diagnosticsDir();
        await (o.json ? outJson({ ...base, path }) : outText(path));
        return EXIT.ok;
      }
      case "list": {
        const reports = await this.diag.listReports();
        if (o.json) await outJson({ ...base, reports });
        else if (reports.length === 0) await out(say`No crash reports.`);
        else {
          // a report's own fields are what a crash wrote, a worker's included: values, one line each
          await out(
            joined(
              reports.map(
                (r) =>
                  say`${named(r.id)}  ${quoted(r.time)}  ${named(r.kind)} (${named(r.proc)})  ${quoted(r.message)}`,
              ),
              "\n",
            ),
          );
        }
        return EXIT.ok;
      }
      default: {
        let crash: unknown;
        try {
          crash = await this.diag.readReport(pos.id as string);
        } catch (e) {
          throw new CommandError(say`${quoted((e as Error).message)}`);
        }
        await outText(
          JSON.stringify(o.json ? { ...base, report: crash } : crash, null, o.json ? 0 : 2),
        );
        return EXIT.ok;
      }
    }
  }

  /** Says why a tool refused, in the command line's words. */
  private async refusedByTool(
    refused: Refusal & { fix?: Sentence },
    o: Options,
    saysAll?: boolean,
  ): Promise<number> {
    const refusal = sheetRefusal(refused);
    await (o.json
      ? outJson(refusedLine(refusal))
      : err(say`error: ${formatRefusal({ ...refusal, ...NO_CALL }, 0, saysAll)}`));
    return EXIT.problems;
  }

  /** The project cannot be rendered at all: print its problems, exit 1. */
  private async blocked(
    problems: Problem[],
    o: Options,
    extra: Record<string, unknown> = {},
    title = say`The project cannot be rendered:`,
  ): Promise<number> {
    if (o.json) await outJson({ ...extra, ok: false, problems, clipErrors: [] });
    else {
      await err(title);
      await report(problems);
    }
    return EXIT.problems;
  }
}

/** Says why a command could not run (JSON on stdout, or text on stderr) and returns `code`. */
async function fail(
  json: boolean,
  message: Sentence,
  code: number,
  usage?: string,
): Promise<number> {
  if (json) {
    await outJson({ ok: false, problems: [], clipErrors: [], error: message });
  } else {
    await err(say`error: ${oneLine(message)}`);
    if (usage) await errText(`\n${usage}`);
  }
  return code;
}

const wantsJson = (parsed: ReturnType<typeof parseArgs>) =>
  parsed.ok ? parsed.options.json === true : parsed.json;

/** A command that can't start at all (its profile folder can't be used): a usage error. */
export const usageFailure = (argv: string[], message: string): Promise<number> =>
  fail(wantsJson(parseArgs(argv)), say`${quoted(message)}`, EXIT.usage);

/** Runs one CLI invocation and returns its exit code. */
export async function runCli(argv: string[], diag: Diagnostics): Promise<number> {
  const parsed = parseArgs(argv);
  const json = wantsJson(parsed);
  if (!parsed.ok) {
    const cmd = parsed.command ? findCommand(parsed.command) : undefined;
    return fail(json, parsed.message, EXIT.usage, cmd ? commandHelp(cmd) : usageText());
  }

  const cli = new Cli(diag);
  const { positionals: pos, options: o } = parsed;
  diag.log("info", "cli command", { command: parsed.command });
  try {
    for (const given of [pos.dir, pos.batch, o.project])
      if (typeof given === "string") refuseAsarFile(userPath(given));
    // the one place access is enforced: a command only declares it (cli-commands.ts)
    const refusal = await accessRefusal(parsed.command, pos, o);
    if (refusal) {
      if (json) await outJson(refusedLine(refusal));
      else await err(formatRefusal({ ...refusal, ...NO_CALL }, 0));
      return EXIT.problems;
    }
    switch (parsed.command) {
      case "validate":
        return await cli.validate(pos, o);
      case "inspect":
        return await cli.inspect(pos, o);
      case "render-frame":
        return await cli.renderFrame(pos, o);
      case "contact-sheet":
        return await cli.contactSheet(pos, o);
      case "measure-sound":
        return await cli.measureSound(pos, o);
      case "export":
        return await cli.export(pos, o);
      case "apply":
        return await cli.apply(pos, o);
      case "import":
        return await cli.import(pos, parsed.rest ?? [], o);
      case "settings":
        return await cli.settings(pos, o);
      case "learn":
        return await cli.learn(pos, o);
      case "mcp":
        return await cli.mcp(parsed.rest ?? [], o);
      case "friction":
        return await cli.friction(o);
      case "diagnostics":
        return await cli.diagnostics(pos, o);
      default: {
        // help
        if (pos.command === undefined) {
          await outText(usageText());
          return EXIT.ok;
        }
        const cmd = findCommand(pos.command);
        if (!cmd)
          return await fail(
            json,
            say`unknown command: ${named(pos.command)}`,
            EXIT.usage,
            usageText(),
          );
        await outText(commandHelp(cmd));
        return EXIT.ok;
      }
    }
  } catch (e) {
    if (e instanceof CommandError) return fail(json, e.said, EXIT.problems);
    if (e instanceof AsarPathError) return fail(json, e.why, EXIT.problems);
    if (e instanceof UsageError) return fail(json, e.said, EXIT.usage);
    const error = e instanceof Error ? e : new Error(String(e));
    const dir = await diag
      .reportCrash({
        kind: "exception",
        proc: "cli",
        message: error.message,
        ...(error.stack ? { stack: error.stack } : {}),
        details: { command: parsed.command },
      })
      .catch(() => undefined);
    return fail(
      json,
      say`unexpected error: ${quoted(error.message)}${dir ? say` (crash report: ${fileNamed(dir)})` : ""}`,
      EXIT.crash,
    );
  } finally {
    await cli.close();
  }
}

/** A track's toggles as `validate` reports them (#55). */
interface TrackState {
  id: string;
  name: string;
  kind: "visual" | "audio";
  locked: boolean;
  hidden: boolean;
  muted: boolean;
}

function trackStates(
  tracks: readonly {
    id: string;
    name?: string;
    kind: "visual" | "audio";
    locked?: boolean;
    hidden?: boolean;
    muted?: boolean;
  }[],
): TrackState[] {
  return tracks.map((t) => ({
    id: t.id,
    name: t.name ?? t.id,
    kind: t.kind,
    locked: t.locked === true,
    hidden: t.kind === "visual" && t.hidden === true,
    muted: t.kind === "audio" && t.muted === true,
  }));
}

/** One line for a track with a toggle on: what it does to the video and to edits. A lock is the
    user's, so the line names no call that undoes it (#55): the agent asks the user first. */
function trackStateLine(t: TrackState): Sentence {
  const what = [
    ...(t.hidden ? [say`hidden: its clips are not drawn in the Preview or the export`] : []),
    ...(t.muted ? [say`muted: its clips are not heard in the Preview or the export`] : []),
    ...(t.hidden || t.muted ? [say`setTrackMeta changes it`] : []),
    ...(t.locked
      ? [
          say`locked by the user: changes to its clips are refused; ask the user before unlocking it`,
        ]
      : []),
  ];
  return say`track ${named(t.id)} ${quoted(t.name)} is ${joined(what, "; ")}`;
}
