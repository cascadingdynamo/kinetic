/**
 * The CLI (`kinetic <command>`, or `npm run cli -- <command>` in the repository): runs inside Electron's main process, see index.ts.
 * Commands, options, usage text and exit codes come from the table in cli-commands.ts.
 *
 * Expected failures (usage errors, project problems, an unwritable output file) are reported and
 * exit 1 or 2. Anything else is a crash: a crash report is written and the exit code is 70.
 */
import { readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BUILTIN_COMPONENTS,
  BUILTIN_MODIFIERS,
  type ClipError,
  exportWarnings,
  FIT_TO_CLIPS,
  named,
  noHiddenBreaks,
  oneLine,
  projectLength,
  quoted,
} from "@kinetic/engine";
import {
  createOperationContext,
  hasErrors,
  isRefusal,
  markMuted,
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
import { coreSettings } from "../shared/settings/core.js";
import { propInfoLine } from "../worker/describe-components.js";
import { storedUserSettings } from "./agent-access.js";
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
import { runSettings } from "./cli-settings.js";
import { KeptHost } from "./kept-host.js";
import { userDataFromEnv, userPath } from "./launch-args.js";
import { listLocales, localesDirFor } from "./locales.js";
import { frictionReport, frictionText } from "./mcp/friction.js";
import { itemsOf, resolveItem } from "./mcp/items.js";
import { isOutside, resolveProjects, setupBlock } from "./mcp/projects.js";
import { serveMcp } from "./mcp/server.js";
import { type Lesson, lessonOf } from "./mcp/tools/learn.js";
import { lookAt, input as lookInput } from "./mcp/tools/look.js";
import { framesWithValues, NOT_IN_VALUES, valuesAt } from "./mcp/values.js";
import { whyNotWrite } from "./output-guard.js";
import { type LoadedProject, loadProjectFolder } from "./project-folder.js";
import { NothingToExportError, RenderBlockedError, RenderHost } from "./render-host.js";
import { keepRevision, newReadId, revisionOf } from "./revisions.js";

type Options = Record<string, string | true>;

class UsageError extends Error {}
/** An expected failure that is not a project problem (exit 1, no crash report). */
class CommandError extends Error {}

function write(stream: NodeJS.WriteStream, text: string): Promise<void> {
  return new Promise((res) => {
    stream.write(text, () => res());
  });
}
// no line breaks but the ones Kinetic writes: JSON and the project's text keep theirs escaped
const out = (text: string) => write(process.stdout, `${noHiddenBreaks(text)}\n`);
const err = (text: string) => write(process.stderr, `${noHiddenBreaks(text)}\n`);

/** Kinetic's settings, with the languages this build has, as the app reads them. */
const settingsHere = async () =>
  coreSettings(await listLocales(localesDirFor(dirname(fileURLToPath(import.meta.url)), {})));

/** The project as far as it can be read without its components (for settings and clip lists). */
function structure(p: LoadedProject): Project | null {
  return p.json === null
    ? null
    : validateProject(p.json, BUILTIN_COMPONENTS, BUILTIN_MODIFIERS).project;
}

/** Signals that stop an export cleanly, and the exit code each gives (128 + its number). */
const STOP_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
type StopSignal = (typeof STOP_SIGNALS)[number];
const STOP_EXIT: Record<StopSignal, number> = {
  SIGINT: EXIT.interrupted,
  SIGTERM: EXIT.terminated,
  SIGHUP: EXIT.hangup,
};

function exitFor(problems: Problem[], clipErrors: ClipError[] = []): number {
  return hasErrors(problems) || clipErrors.length > 0 ? EXIT.problems : EXIT.ok;
}

function formatClipErrors(errors: ClipError[]): string {
  return [
    "Clips that failed to draw:",
    ...errors.map(
      (e) => `  ${e.clipId} (${e.component}) at frame ${e.frame}: ${e.message} [${e.kind}]`,
    ),
  ].join("\n");
}

function summary(problems: Problem[]): string {
  const count = (severity: Problem["severity"]) =>
    problems.filter((p) => p.severity === severity).length;
  const suggestions = count("suggestion");
  const n = (k: number, w: string) => `${k} ${w}${k === 1 ? "" : "s"}`;
  const base = `${n(count("error"), "error")}, ${n(count("warning"), "warning")}`;
  return suggestions > 0 ? `${base}, ${n(suggestions, "suggestion")}` : base;
}

/** A text of someone else's, without the characters that could steer the terminal. */
const plain = (text: string) => text.replace(/[^\P{Cc}\n\t]/gu, "");

/** A lesson for a person (a technique's files are someone else's). */
function lessonText({ title, summary, note, body, files, topics, skipped }: Lesson): string {
  const line = (t: NonNullable<Lesson["topics"]>[number]) =>
    `${t.topic}  ${t.summary}${t.source === "project" ? " (from the project)" : ""}`;
  const lines = [
    title,
    ...(summary ? [summary] : []),
    ...(note ? ["", note] : []),
    ...(topics ? ["", ...topics.map(line)] : []),
    ...(body ? ["", body.trimEnd()] : []),
    ...(files?.length ? ["", "Files:", ...files.map((f) => `  ${f.file} (${f.bytes} bytes)`)] : []),
    ...(skipped ? ["", "Skipped:", ...skipped.map((s) => `  ${s.folder}: ${s.why}`)] : []),
  ];
  return plain(lines.join("\n"));
}

/** Prints problems and clip errors in human mode. */
async function report(problems: Problem[], clipErrors: ClipError[] = []): Promise<void> {
  if (problems.length > 0) await out(plain(`${formatProblems(problems)}\n${summary(problems)}`));
  if (clipErrors.length > 0) await out(plain(formatClipErrors(clipErrors)));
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
    throw new CommandError(`cannot write ${outFile}: ${(e as Error).message}`);
  }
}

/** Where a refusal that isn't one call's fault is. */
const NO_CALL = { index: null, type: null, at: "" };

/** What the command line calls the names in the texts of the `look` and `find` tools. */
const SHEET_NAMES: Record<string, string> = {
  item: "--clip",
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
};
/** A text of a tool as the command line says it. */
const sheetText = (text: string) =>
  text.replace(/`(\w+)`/g, (whole, name: string) => SHEET_NAMES[name] ?? whole);

/** A tool's refusal as the command line says it. */
const sheetRefusal = (refusal: Refusal & { fix?: string }) => ({
  ...refusal,
  message: zoneText(sheetText(refusal.message)),
  ...(refusal.field ? { field: SHEET_NAMES[refusal.field] ?? refusal.field } : {}),
  ...(refusal.fix ? { fix: sheetText(refusal.fix) } : {}),
});

/** An option's whole numbers: one, or `count` of them (0: any number) with commas between. */
function wholeNumbers(o: Options, name: string, count: number): number[] | undefined {
  const given = o[name];
  if (given === undefined) return undefined;
  const all = String(given).split(",");
  if (all.some((n) => !/^\d{1,15}$/.test(n)) || (count > 0 && all.length !== count))
    throw new UsageError(
      `--${name} must be ${count === 1 ? "a whole number" : `${count > 0 ? `${count} ` : ""}whole numbers with commas between them`}`,
    );
  return all.map(Number);
}

/** The most frames `inspect --clip` gives at once: all of them are in memory. */
const MAX_VALUE_FRAMES = 10_000;

/** The one JSON shape of a refused command, whoever refuses it. */
const refusedLine = (refusal: Refusal, problems: Problem[] = []): string =>
  JSON.stringify({
    type: "error",
    ok: false,
    problems,
    clipErrors: [],
    refused: { ...NO_CALL, ...refusal },
    error: refusal.message,
  });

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

class Cli {
  private readonly host = new KeptHost(() => RenderHost.start({ diagnostics: this.diag }));

  constructor(private readonly diag: Diagnostics) {}

  private renderHost(): Promise<RenderHost> {
    return this.host.get();
  }

  async close(): Promise<void> {
    await this.host.close();
  }

  /** Loads the folder and validates it in the render host. Blocked projects skip the host. */
  private async inspectProject(dir: string) {
    const loaded = await loadProjectFolder(userPath(dir));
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
      await out(
        JSON.stringify({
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
        }),
      );
      return code;
    }
    if (problems.length === 0) await out(`${dir}: no problems`);
    else await report(problems);
    for (const t of toggled) await out(`note: ${trackStateLine(t)}`);
    return code;
  }

  /** What a clip is drawn with at frames (`inspect --clip`). */
  private async clipValues(dir: string, o: Options): Promise<number> {
    const listed = wholeNumbers(o, "frames", 0);
    const [from, to, every] = ["from", "to", "every"].map((n) => wholeNumbers(o, n, 1)?.[0]);
    if (listed && [from, to, every].some((n) => n !== undefined))
      throw new UsageError("give --frames or a range (--from, --to, --every), not both");
    if (every === 0) throw new UsageError("--every must be at least 1");
    if (from !== undefined && to !== undefined && from > to)
      throw new UsageError(`--from (${from}) must not be after --to (${to})`);
    const { loaded, problems, components } = await this.inspectProject(dir);
    const project = structure(loaded);
    if (!project) return this.blocked(problems, o);

    const refuse = async (refusal: Refusal & { fix?: string }) => {
      const { message, accepted, fix } = refusal;
      const near = (Array.isArray(accepted) ? accepted : []) as { id: string; where: string }[];
      const lines = [
        `error: ${oneLine(message)}`,
        ...near.map((n) => `  ${oneLine(n.id)}  (${oneLine(n.where)})`),
        fix && oneLine(fix),
      ];
      // why no components loaded: a refusal alone can't say
      const why = Object.keys(components).length === 0 ? problems : [];
      if (o.json) await out(refusedLine(refusal, why));
      else {
        await err(plain(lines.filter(Boolean).join("\n")));
        await report(why);
      }
      return EXIT.problems;
    };
    const atMost = (count: number) => {
      if (count > MAX_VALUE_FRAMES)
        throw new UsageError(
          `that is ${count} frames, and at most ${MAX_VALUE_FRAMES} fit: give fewer, or a range with --every`,
        );
    };
    const clips = itemsOf(project).filter((i) => i.kind === "clip");
    const clip = resolveItem(clips, String(o.clip), "--clip");
    if (isRefusal(clip))
      return refuse(
        clip.code === "item.notFound"
          ? {
              ...clip,
              message: `No clip has the id or exact name ${JSON.stringify(o.clip)}. Use one that inspect lists.`,
              fix: "`kinetic inspect <dir>` without --clip lists every clip.",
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
      await out(JSON.stringify({ ok: code === EXIT.ok, problems, clipErrors: [], ...told }));
      return code;
    }
    const why = clip.short.not_on_screen as string[] | undefined;
    if (why) await out(`note: it isn't on screen: ${why.join(", ")}`);
    for (const { at_frame, ...rest } of values)
      await out(plain(`frame ${at_frame}: ${JSON.stringify(rest)}`));
    await out(`note: ${NOT_IN_VALUES}`);
    await report(problems);
    return code;
  }

  async inspect(pos: Record<string, string>, o: Options): Promise<number> {
    const dir = pos.dir as string;
    if (o.clip !== undefined) return this.clipValues(dir, o);
    const alone = ["frames", "from", "to", "every"].find((n) => o[n] !== undefined);
    if (alone) throw new UsageError(`--${alone} needs --clip`);
    const readAt = Date.now();
    const { loaded, problems, components } = await this.inspectProject(dir);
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
    const revision = bytes
      ? newReadId(await keepRevision(loaded.dir, bytes).catch(() => revisionOf(bytes)), readAt)
      : null;
    if (o.json) {
      await out(
        JSON.stringify({
          ok: code === EXIT.ok,
          problems,
          clipErrors: [],
          settings: project?.settings ?? null,
          length,
          revision,
          tracks,
          components,
        }),
      );
      return code;
    }
    const lines: string[] = [];
    if (revision) lines.push(`Revision: ${revision}`);
    if (project) {
      const s = project.settings;
      lines.push(
        `${dir}: ${s.width}x${s.height}, ${s.fps} fps, ${length} frames (${sec(length ?? 0)} s${s.durationFrames === FIT_TO_CLIPS ? ", matching the final clip" : ""}), background ${s.background}`,
        "",
        "Tracks (clip frames: from-to, to is exclusive):",
      );
      for (const t of tracks) {
        const states = [
          t.kind,
          ...(t.locked ? ["locked"] : []),
          ...("hidden" in t && t.hidden ? ["hidden"] : []),
          ...("muted" in t && t.muted ? ["muted"] : []),
        ];
        lines.push(`  ${named(t.id)} ${quoted(t.name)} (${states.join(", ")})`);
        for (const c of t.clips) {
          const what = "component" in c ? c.component : `audio ${c.asset}`;
          lines.push(
            `    ${c.id}  ${what}  ${c.from}-${c.to}  (${c.fromSeconds}-${c.toSeconds} s)`,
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
    if (names.length > 0) lines.push("", "Components:");
    for (const name of names) {
      const c = components[name];
      if (!c) continue;
      lines.push(`  ${name} (${c.source}${used.has(name) ? ", used" : ""})`);
      for (const [prop, d] of Object.entries(c.props)) lines.push(`    ${propInfoLine(prop, d)}`);
    }
    await out(lines.map(oneLine).join("\n"));
    await report(problems);
    return code;
  }

  async renderFrame(pos: Record<string, string>, o: Options): Promise<number> {
    const frameText = o.frame as string;
    if (!/^\d+$/.test(frameText)) throw new UsageError("--frame must be a whole number");
    const frame = Number(frameText);
    const outFile = userPath(o.out as string);
    const loaded = await loadProjectFolder(userPath(pos.dir as string));
    const shape = structure(loaded);
    // a project of length 0 still has frame 0: its background
    const last = shape ? Math.max(projectLength(shape), 1) - 1 : undefined;
    if (last !== undefined && frame > last) {
      throw new UsageError(`frame must be between 0 and ${last}`);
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
      await out(
        JSON.stringify({
          ok: code === EXIT.ok,
          problems: r.problems,
          clipErrors: r.clipErrors,
          frame,
          out: outFile,
        }),
      );
    } else {
      await out(`Wrote ${outFile} (frame ${frame})`);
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
      throw new UsageError(`--${option}: ${issue?.message}`);
    }
    const outFile = userPath(o.out as string);
    if (!(await stat(dirname(outFile)).catch(() => null))?.isDirectory())
      throw new CommandError(`cannot write ${outFile}: its folder doesn't exist`);
    const loaded = await loadProjectFolder(userPath(pos.dir as string));
    await spareProject(loaded, outFile);
    const seen = await lookAt(loaded, given.data, {
      renderer: () => this.renderHost(),
      signal: new AbortController().signal,
    });
    if (isRefusal(seen)) {
      const refusal = sheetRefusal(seen);
      await (o.json
        ? out(refusedLine(refusal))
        : err(`error: ${formatRefusal({ ...refusal, ...NO_CALL }, 0)}`));
      return EXIT.problems;
    }
    await writePicture(loaded, outFile, seen.png);
    const { problems, clipErrors, told } = seen;
    const note = sheetText(told.note);
    const code = told.not_drawn_frames ? EXIT.problems : exitFor(problems, clipErrors);
    if (o.json) {
      const { clip_errors: _, ...rest } = told;
      await out(
        JSON.stringify({ ok: code === EXIT.ok, problems, clipErrors, out: outFile, ...rest, note }),
      );
      return code;
    }
    await out(`Wrote ${outFile} (frames ${told.frames.map((f) => f.at_frame).join(", ")})`);
    await out(zoneText(note));
    for (const c of told.outside_safe_zone ?? [])
      await out(
        zoneText(
          `note: ${c.clip.name} is outside the safe zone at frames ${c.at_frames.join(", ")}: ${c.covered_by.join(", ")}`,
        ),
      );
    await report(problems, clipErrors);
    return code;
  }

  async export(pos: Record<string, string>, o: Options): Promise<number> {
    if (typeof o.as === "string" && agentBy(o.as) === null)
      throw new UsageError(`--as must be ${AGENT_NAME_RULE}`);
    const outFile = userPath(o.out as string);
    const loaded = await loadProjectFolder(userPath(pos.dir as string));
    const settings = structure(loaded)?.settings;
    const tty = !o.json && process.stdout.isTTY === true;
    const started = Date.now();
    // Ctrl+C, a kill or a closed terminal (SIGHUP; on Windows, closing the console window)
    // stops the export: exportMp4 then removes <out>.partial (only if it is still its own).
    const ac = new AbortController();
    let stoppedBy: StopSignal | undefined;
    const handlers = STOP_SIGNALS.map((sig) => {
      const on = () => {
        stoppedBy ??= sig;
        ac.abort();
      };
      process.on(sig, on);
      return [sig, on] as const;
    });
    let r: { problems: Problem[]; clipErrors: ClipError[] };
    try {
      r = await (await this.renderHost()).exportMp4(
        loaded,
        outFile,
        (done, total) => {
          if (o.json) void out(JSON.stringify({ type: "progress", done, total }));
          else if (tty) process.stdout.write(`\rRendering ${done}/${total}`);
        },
        ac.signal,
      );
    } catch (e) {
      if (tty) await out("");
      if (stoppedBy && e instanceof Error && e.name === "AbortError") {
        const message = `export stopped by ${stoppedBy}; no file was written`;
        if (o.json) {
          await out(
            JSON.stringify({
              type: "error",
              ok: false,
              problems: [],
              clipErrors: [],
              error: message,
            }),
          );
        } else await err(oneLine(message));
        return STOP_EXIT[stoppedBy];
      }
      if (e instanceof RenderBlockedError) return this.blocked(e.problems, o, { type: "error" });
      if (e instanceof NothingToExportError) throw new CommandError(e.message);
      if (e instanceof Error && e.message.startsWith("cannot write")) {
        throw new CommandError(e.message);
      }
      throw e;
    } finally {
      for (const [sig, on] of handlers) process.off(sig, on);
    }
    if (tty) await out("");
    const renderSeconds = Math.round((Date.now() - started) / 100) / 10;
    const shape = structure(loaded);
    const seconds = settings && shape ? projectLength(shape) / settings.fps : null;
    const warnings = shape ? exportWarnings(shape) : [];
    const code = exitFor(r.problems, r.clipErrors);
    if (o.json) {
      await out(
        JSON.stringify({
          type: "done",
          ok: code === EXIT.ok,
          problems: r.problems,
          clipErrors: r.clipErrors,
          warnings,
          out: outFile,
          seconds,
          renderSeconds,
        }),
      );
    } else {
      await out(`Wrote ${outFile} (${seconds ?? "?"} s of video) in ${renderSeconds} s`);
      for (const w of warnings) await out(`warning: ${w}`);
      await report(r.problems, r.clipErrors);
    }
    return code;
  }

  async apply(pos: Record<string, string>, o: Options): Promise<number> {
    const agent = typeof o.as === "string" ? o.as : DEFAULT_AGENT;
    if (agentBy(agent) === null) throw new UsageError(`--as must be ${AGENT_NAME_RULE}`);
    const dryRun = o["dry-run"] === true;
    const revision = typeof o.base === "string" ? o.base : undefined;
    const request = typeof o.request === "string" ? o.request : undefined;
    if (request !== undefined && !AGENT_NAME.test(request))
      throw new UsageError(`--request must be ${AGENT_NAME_RULE}`);
    const base = { problems: [], clipErrors: [] };
    const batchFile = userPath(pos.batch as string);
    let text: string;
    try {
      text = await readFile(batchFile, "utf8");
    } catch (e) {
      throw new CommandError(`cannot read ${batchFile}: ${(e as Error).message}`);
    }
    const read = readBatch(text);
    const total = "calls" in read ? read.calls.length : read.total;
    const refused = async (refusal: ApplyRefusal) => {
      if (o.json) await out(refusedLine(refusal));
      else await err(formatRefusal(refusal, total));
      return EXIT.problems;
    };
    if ("refusal" in read) return refused(read.refusal);
    // Ctrl+C, a kill or a closed terminal: never half a write. Before the write starts (also while
    // it waits for another Kinetic's) nothing is written; once it has, it ends (it is one atomic
    // rename, a moment), then the command stops
    let stoppedBy: StopSignal | undefined;
    // a wait for another Kinetic's write ends at once (`write-lock.ts`), writing nothing
    const stop = new AbortController();
    const handlers = STOP_SIGNALS.map((sig) => {
      const on = () => {
        stoppedBy ??= sig;
        stop.abort();
      };
      process.on(sig, on);
      return [sig, on] as const;
    });
    let r: ApplyResult | undefined;
    try {
      // the operations see the project's own components' props, as the app's do: from a load in
      // the render worker (none when they don't build: an operation that needs them says so)
      const { loaded } = await this.inspectProject(pos.dir as string);
      const table = this.host.host?.componentTable(loaded.dir) ?? null;
      if (!stoppedBy)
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
      for (const [sig, on] of handlers) process.off(sig, on);
    }
    if (stoppedBy) {
      const written = r?.ok === true && r.written;
      const snapshot = r?.ok === true ? (r.snapshot ?? null) : null;
      const message = `apply stopped by ${stoppedBy}; ${written ? "the batch was written whole" : "nothing was written"}`;
      // a write refused meanwhile says why too
      const refusal = r?.ok === false ? r.refusal : undefined;
      if (o.json)
        await out(
          JSON.stringify({
            ok: false,
            ...base,
            stopped: stoppedBy,
            written,
            snapshot,
            ...(refusal ? { refused: refusal } : {}),
            error: message,
          }),
        );
      else {
        if (refusal) await err(formatRefusal(refusal, total));
        await err(oneLine(message));
      }
      return STOP_EXIT[stoppedBy];
    }
    if (!r) throw new Error("apply: no result");
    if (!r.ok) return refused(r.refusal);
    if (o.json)
      await out(
        JSON.stringify({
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
        }),
      );
    else await out(formatApplied(join(pos.dir as string, "project.json"), total, r));
    return EXIT.ok;
  }

  async settings(pos: Record<string, string>, o: Options): Promise<number> {
    if (typeof o.as === "string" && agentBy(o.as) === null)
      throw new UsageError(`--as must be ${AGENT_NAME_RULE}`);
    const r = await runSettings(pos, {
      userDataDir: app.getPath("userData"),
      settings: await settingsHere(),
      ...(typeof o.project === "string" ? { projectDir: userPath(o.project) } : {}),
      ...(typeof o.as === "string" ? { agent: o.as } : {}),
    });
    if (!r.ok) {
      await (o.json ? out(refusedLine(r.refusal)) : err(r.text));
      return EXIT.problems;
    }
    await out(
      o.json ? JSON.stringify({ ok: true, problems: [], clipErrors: [], ...r.json }) : r.text,
    );
    return EXIT.ok;
  }

  async learn(pos: Record<string, string>, o: Options): Promise<number> {
    const given = typeof o.project === "string" ? [userPath(o.project)] : [];
    const [project = null] = await resolveProjects(given).catch((e: Error) => {
      throw new UsageError(`learn: ${e.message}`);
    });
    const r = await lessonOf(pos.topic === undefined ? {} : { topic: pos.topic }, project);
    if (isRefusal(r)) {
      const near = (r.accepted as string[] | undefined) ?? [];
      await (o.json ? out(refusedLine(r)) : err([r.message, ...near].map(oneLine).join("\n  ")));
      return EXIT.problems;
    }
    await out(
      o.json ? JSON.stringify({ ok: true, problems: [], clipErrors: [], ...r }) : lessonText(r),
    );
    return EXIT.ok;
  }

  async mcp(folders: readonly string[], o: Options): Promise<number> {
    const projects = await resolveProjects(folders.map((f) => userPath(f))).catch((e: Error) => {
      throw new UsageError(`mcp: ${e.message}`);
    });
    if (o.config) {
      const script = process.defaultApp ? process.argv[1] : undefined;
      await out(
        setupBlock(o.dev ? [...projects, "--dev"] : projects, {
          platform: process.platform,
          execPath: process.execPath,
          ...(script === undefined ? {} : { script: resolve(script) }),
          bridge: join(dirname(fileURLToPath(import.meta.url)), "mcp-bridge.cjs"),
          env: { ...process.env, KINETIC_USER_DATA: userDataFromEnv() },
        }),
      );
      return EXIT.ok;
    }
    const end = await serveMcp({
      projects,
      userDataDir: app.getPath("userData"),
      settings: await settingsHere(),
      diagnostics: this.diag,
      renderHost: () => this.renderHost(),
      stopSignals: STOP_SIGNALS,
      dev: o.dev === true,
    });
    if (end instanceof Error) throw new CommandError(`mcp: the server ended: ${end.message}`);
    return end ? STOP_EXIT[end as StopSignal] : EXIT.ok;
  }

  async friction(o: Options): Promise<number> {
    const versions = await frictionReport(app.getPath("userData")).catch((e: Error) => {
      throw new CommandError(`friction: its log can't be read: ${e.message}`);
    });
    await out(
      o.json
        ? JSON.stringify({ ok: true, problems: [], clipErrors: [], versions })
        : frictionText(versions),
    );
    return EXIT.ok;
  }

  async diagnostics(pos: Record<string, string>, o: Options): Promise<number> {
    const base = { ok: true, problems: [], clipErrors: [] };
    switch (pos.action) {
      case "path": {
        const path = diagnosticsDir();
        await out(o.json ? JSON.stringify({ ...base, path }) : path);
        return EXIT.ok;
      }
      case "list": {
        const reports = await this.diag.listReports();
        if (o.json) await out(JSON.stringify({ ...base, reports }));
        else if (reports.length === 0) await out("No crash reports.");
        else {
          await out(
            reports
              .map((r) => `${r.id}  ${r.time}  ${r.kind} (${r.proc})  ${r.message}`)
              .join("\n"),
          );
        }
        return EXIT.ok;
      }
      default: {
        let crash: unknown;
        try {
          crash = await this.diag.readReport(pos.id as string);
        } catch (e) {
          throw new CommandError((e as Error).message);
        }
        await out(
          JSON.stringify(o.json ? { ...base, report: crash } : crash, null, o.json ? 0 : 2),
        );
        return EXIT.ok;
      }
    }
  }

  /** The project cannot be rendered at all: print its problems, exit 1. */
  private async blocked(
    problems: Problem[],
    o: Options,
    extra: Record<string, unknown> = {},
  ): Promise<number> {
    if (o.json) await out(JSON.stringify({ ...extra, ok: false, problems, clipErrors: [] }));
    else {
      await err("The project cannot be rendered:");
      await report(problems);
    }
    return EXIT.problems;
  }
}

/** Says why a command could not run (JSON on stdout, or text on stderr) and returns `code`. */
async function fail(json: boolean, message: string, code: number, usage?: string): Promise<number> {
  if (json) {
    await out(JSON.stringify({ ok: false, problems: [], clipErrors: [], error: message }));
  } else {
    await err(`error: ${oneLine(message)}`);
    if (usage) await err(`\n${usage}`);
  }
  return code;
}

const wantsJson = (parsed: ReturnType<typeof parseArgs>) =>
  parsed.ok ? parsed.options.json === true : parsed.json;

/** A command that can't start at all (its profile folder can't be used): a usage error. */
export const usageFailure = (argv: string[], message: string): Promise<number> =>
  fail(wantsJson(parseArgs(argv)), message, EXIT.usage);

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
    // the one place access is enforced: a command only declares it (cli-commands.ts)
    const refusal = await accessRefusal(parsed.command, pos, o);
    if (refusal) {
      if (json) await out(refusedLine(refusal));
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
      case "export":
        return await cli.export(pos, o);
      case "apply":
        return await cli.apply(pos, o);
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
          await out(usageText());
          return EXIT.ok;
        }
        const cmd = findCommand(pos.command);
        if (!cmd)
          return await fail(json, `unknown command: ${pos.command}`, EXIT.usage, usageText());
        await out(commandHelp(cmd));
        return EXIT.ok;
      }
    }
  } catch (e) {
    if (e instanceof UsageError) return fail(json, e.message, EXIT.usage);
    if (e instanceof CommandError) return fail(json, e.message, EXIT.problems);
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
      `unexpected error: ${error.message}${dir ? ` (crash report: ${dir})` : ""}`,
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
function trackStateLine(t: TrackState): string {
  const what = [
    ...(t.hidden ? ["hidden: its clips are not drawn in the Preview or the export"] : []),
    ...(t.muted ? ["muted: its clips are not heard in the Preview or the export"] : []),
    ...(t.hidden || t.muted ? ["setTrackMeta changes it"] : []),
    ...(t.locked
      ? ["locked by the user: changes to its clips are refused; ask the user before unlocking it"]
      : []),
  ];
  return `track ${named(t.id)} ${quoted(t.name)} is ${what.join("; ")}`;
}
