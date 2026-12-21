/** Main owns renderer losses. A draw notice is only a clue until Electron reports the loss. */
import { createHash, randomUUID } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  BUILTIN_COMPONENTS,
  BUILTIN_MODIFIERS,
  jsonBytes,
  projectLength,
  resolveFrame,
} from "@kinetic/engine";
import { validateProject } from "@kinetic/project";
import { z } from "zod";
import type { Diagnostics } from "../diagnostics/index.js";
import type { DraftVersion, ProjectPayload } from "../shared/bridge.js";
import { disabledClips, type RenderState, retryTarget } from "../shared/render-recovery.js";
import type { DrawNotice, LoadPayload } from "../worker/protocol.js";
import { parseJsonText, writeJsonSync } from "./atomic-file.js";
import { rejectedReload } from "./load-payload.js";
import { withWriteLockSync } from "./write-lock.js";

const Draw = z.strictObject({
  clipId: z.string(),
  component: z.string(),
  frame: z.int().nonnegative(),
});
const Timeout = z.strictObject({ timedOut: z.string() });
const State = z.strictObject({
  revision: z.uuid(),
  crashes: z.array(Draw),
  retries: z
    .array(z.strictObject({ component: z.string().nullable(), revision: z.uuid() }))
    .optional(),
  unknown: z.literal([0, 1, 2]),
});

const MAX_RELOADS = 3;

/** A page can finish loading and still die immediately. Only closing the failing project
    earns a fresh budget. Give a repeatedly failing start screen a final bounded attempt. */
export class WindowRestarts {
  private reloads = 0;

  next(): "reload" | "close-project" | "stop" {
    if (++this.reloads <= MAX_RELOADS) return "reload";
    return this.reloads === MAX_RELOADS + 1 ? "close-project" : "stop";
  }

  projectClosed(): void {
    this.reloads = 0;
  }
}

/** A snapshot reaches the same dependencies from deeper in the tree. Only the digest ignores
    esbuild's relative module labels. The actual source text and the displayed map stay intact. */
function buildIdentity(code: string): string {
  const marker = "//# sourceMappingURL=data:application/json;base64,";
  const at = code.lastIndexOf(marker);
  if (at < 0 || !code.includes("node_modules/")) return code;
  try {
    const map = parseJsonText(Buffer.from(code.slice(at + marker.length), "base64"));
    if (typeof map !== "object" || !map || !("sources" in map) || !Array.isArray(map.sources))
      return code;
    const label = /^(\/\/ | {2}")?(?:\.\.\/)+(?=node_modules\/)/gm;
    map.sources = map.sources.map((s: string) => s.replace(label, "$1"));
    return JSON.stringify([code.slice(0, at).replace(label, "$1"), map]);
  } catch {
    return code;
  }
}

/** Neither a different spelling of the same folder nor a project.json edit authorizes a retry. */
export function recoveryFile(dir: string, code: string): string {
  let folder = resolve(dir);
  try {
    folder = realpathSync.native(folder);
  } catch {
    // A moved or unavailable project still has its original absolute path.
  }
  const hash = createHash("sha256")
    .update(folder)
    .update("\0")
    .update(buildIdentity(code))
    .digest("hex");
  return `render-${hash}.json`;
}

export function verifiedDraw(doc: unknown, notice: unknown): DrawNotice | undefined {
  const { data } = Draw.safeParse(notice);
  if (!data) return;
  try {
    const { project } = validateProject(doc, BUILTIN_COMPONENTS, BUILTIN_MODIFIERS);
    if (!project || data.frame >= projectLength(project)) return;
    const matches = resolveFrame(project, new Map(), data.frame).items.filter(
      (c) => c.clipId === data.clipId,
    );
    const clip = matches[0];
    if (matches.length === 1 && clip && clip.component === data.component)
      return { clipId: clip.clipId, component: clip.component, frame: data.frame };
  } catch {
    // A failed reconstruction must never prevent the window from reopening.
  }
}

export class RenderRecovery {
  /** Keep only this process's unsaved losses. Another process can retry a durable hold. */
  private readonly unsaved = new Map<string, { base: string | undefined; delta: RenderState }>();

  constructor(
    readonly userData: string,
    private readonly diagnostics?: Pick<Diagnostics, "log">,
  ) {}

  read(file: string): RenderState | undefined {
    const disk = this.disk(file);
    const local = this.unsaved.get(file);
    if (!local) return disk;
    // A lock failure in this process must not hide a later loss in another one or let a
    // button referring to the old state clear it.
    if (disk?.revision !== local.base) {
      local.base = disk?.revision;
      local.delta = { ...local.delta, revision: randomUUID() };
      delete local.delta.retries;
    }
    if (!disk) return local.delta;
    const crashes = new Map(disk.crashes.map((c) => [c.component, c]));
    for (const c of local.delta.crashes) crashes.set(c.component, c);
    return {
      ...disk,
      ...local.delta,
      crashes: [...crashes.values()],
      unknown: Math.min(2, local.delta.unknown + disk.unknown) as RenderState["unknown"],
    };
  }

  private disk(file: string): RenderState | undefined {
    const path = join(this.userData, file);
    try {
      const stat = lstatSync(path);
      if (stat.isFile() && stat.size <= 4 * 1024 * 1024) {
        const result = State.safeParse(parseJsonText(readFileSync(path)));
        if (result.success) return result.data;
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
    }
    // Do not guess that it is safe to render when we can't read an existing record.
    return { revision: "unreadable", unknown: 2, crashes: [] };
  }

  lost(file: string, draw: DrawNotice | undefined, preview = false): void {
    const update = (old: RenderState | undefined): RenderState => {
      const crashes = old?.crashes ?? [];
      const unknown = old?.unknown ?? 0;
      if (draw)
        return {
          ...old,
          revision: randomUUID(),
          unknown,
          crashes: [...crashes.filter((c) => c.component !== draw.component), draw],
        };
      return { ...old, revision: randomUUID(), crashes, unknown: preview || unknown ? 2 : 1 };
    };
    // Commit before replacing the renderer. A concurrent CLI and window must keep both losses.
    const stored = withWriteLockSync(this.userData, () => this.save(file, update(this.read(file))));
    if (!stored?.value) {
      const base = this.disk(file)?.revision;
      this.unsaved.set(file, { base, delta: update(this.unsaved.get(file)?.delta) });
      this.diagnostics?.log("warn", "Could not save renderer recovery. Kept for this session.");
    }
  }

  /** Only a request from the live editor for the same failure can clear it. */
  retry(
    file: string,
    revision: string | undefined,
    component?: string | null,
    watchdogOnly = false,
  ): RenderState | undefined {
    const release = (persist: boolean) => {
      const old = this.read(file);
      if (old?.revision !== revision || (!old && !watchdogOnly)) return;
      const state = old ?? { crashes: [], unknown: 0 as const };
      const held = state.crashes.length > 0 || state.unknown === 2;
      if (watchdogOnly ? held || component !== undefined : !held) return;
      const crashes =
        component === undefined ? [] : state.crashes.filter((c) => c.component !== component);
      if (typeof component === "string" && crashes.length === state.crashes.length) return;
      if (component === null && state.unknown !== 2) return;
      const next: RenderState = {
        ...state,
        revision: randomUUID(),
        crashes,
        unknown: watchdogOnly || typeof component === "string" ? state.unknown : 0,
      };
      // An idle host may miss both the crash and the retry between jobs. A later crash
      // never grants another attempt, so remember only the latest explicit release.
      if (component !== null) {
        const keep =
          component === undefined
            ? []
            : (old?.retries ?? []).filter((r) => r.component !== component);
        next.retries = [...keep, { component: component ?? null, revision: next.revision }];
      }
      if (persist && this.save(file, next)) return next;
      // Only an exclusively local hold may be released locally. A durable record stays
      // authoritative until a successful write under its lock.
      const local = this.unsaved.get(file);
      const base = local ? local.base : revision;
      if (watchdogOnly ? this.disk(file)?.revision === base : local && !this.disk(file)) {
        const delta = watchdogOnly ? { ...next, unknown: local?.delta.unknown ?? 0 } : next;
        this.unsaved.set(file, { base, delta });
        return next;
      }
    };
    const result = withWriteLockSync(this.userData, () => release(true));
    if (!result) return release(false);
    return result?.value;
  }

  private save(file: string, state: RenderState): boolean {
    if (this.disk(file)?.revision === "unreadable") return false;
    if (!writeJsonSync(this.userData, file, state)) return false;
    this.unsaved.delete(file);
    return true;
  }
}

interface PreviewLoad {
  id: number;
  file: string;
  project: unknown;
  draw?: DrawNotice | undefined;
}

/** A document drawn beside the editor's. `frame`: its worker began. */
type Copy = PreviewLoad & { revision: string | undefined; frame?: number };

/** How long after a draft's drawing ended a lost page may still be its doing. */
const DRAFT_AFTERMATH_MS = 5000;

const drawingOf = ({ file, project }: Copy) =>
  createHash("sha256")
    .update(JSON.stringify([file, project]))
    .digest("hex");

/** The editor, its one-frame snapshot worker and the workers of a draft's review share a
    renderer, but only the editor can retry. Main supplies the folder, component code and project. */
export class PreviewRecovery {
  private next = 0;
  private current:
    | (PreviewLoad & { recovery: RenderState | undefined; writes: number })
    | undefined;
  /** The worker can still be drawing an earlier document while reloads queue behind it. */
  private drawing: PreviewLoad | undefined;
  private snapshot: Copy | undefined;
  /** The reviewed draft's versions, and the newest ask for each: an older one's answer is late. */
  private readonly drafts = new Map<DraftVersion, Copy>();
  private readonly asked = new Map<DraftVersion, number>();
  /** When a version last ended (`performance.now()`). */
  private draftEnded = Number.NEGATIVE_INFINITY;
  /** What a reviewed draft was as it was drawn when the page was lost. It shares the project's
      folder and code, but nobody accepted its values: a record there would stop the Preview. */
  private readonly crashed = new Set<string>();

  constructor(
    private readonly storage: RenderRecovery,
    private readonly publish: (id: number, state: RenderState | undefined) => void,
  ) {}

  attach(p: ProjectPayload, latestWrite = 0): ProjectPayload {
    if (!p.load) return p;
    // The history gate drops old reads and a rejected load leaves the previous picture on
    // screen. Neither can transfer authority over its crash notices or its retry button.
    if (p.reason === "reload") {
      if (p.writes !== undefined && p.writes < Math.max(this.current?.writes ?? 0, latestWrite))
        return { ...p, load: null, superseded: true };
      this.crashed.clear(); // its files changed: any draft may draw now
      const rejected = rejectedReload(p.load);
      if (rejected) return { ...p, load: null, problems: [...p.problems, ...rejected] };
    }
    // Reloading the live document doesn't replace a snapshot still being drawn.
    if (p.reason === "open") this.clear();
    if (p.load.readOnly || typeof p.load.componentCode !== "string") {
      this.current = undefined;
      this.drawing = undefined;
      return p;
    }
    const id = ++this.next;
    const file = recoveryFile(p.dir, p.load.componentCode);
    const recovery = this.storage.read(file);
    if (this.current?.file !== file || this.current.recovery?.revision !== recovery?.revision)
      this.drawing = undefined;
    this.current = { id, file, project: p.load.project, recovery, writes: p.writes ?? latestWrite };
    return { ...p, load: { ...p.load, previewId: id, recovery } };
  }

  /** Selection alone doesn't mean the page is running this build. */
  prepareSnapshot(dir: string, load: LoadPayload): LoadPayload {
    const { copy, payload } = this.copyOf(dir, load);
    this.snapshot = copy;
    return payload;
  }

  /** Ends the version's render; the answer to this ask goes to `prepareDraft` with its number. */
  askDraft(version: DraftVersion): number {
    const turn = ++this.next;
    this.endDraft(version);
    this.asked.set(version, turn);
    return turn;
  }

  /** The review closed: ends both versions, and an ask still being read is late. */
  endDrafts(): void {
    for (const version of [...this.drafts.keys()]) this.endDraft(version);
    this.asked.clear();
  }

  private endDraft(version: DraftVersion): void {
    if (this.drafts.delete(version)) this.draftEnded = performance.now();
  }

  /** Whether `turn` is still the newest ask for the version, in the same project. */
  asksDraft = (version: DraftVersion, turn: number) => this.asked.get(version) === turn;

  /** Null once a newer ask, or another project, took its place. "crashed": drawing the same lost
      the page, and no file of the project changed since. */
  prepareDraft(
    version: DraftVersion,
    turn: number,
    dir: string,
    load: LoadPayload,
  ): LoadPayload | "crashed" | null {
    if (this.asked.get(version) !== turn) return null;
    const { copy, payload } = this.copyOf(dir, load);
    if (this.crashed.size > 0 && this.crashed.has(drawingOf(copy))) return "crashed";
    this.drafts.set(version, copy);
    return payload;
  }

  private copyOf(dir: string, load: LoadPayload): { copy: Copy; payload: LoadPayload } {
    const file = recoveryFile(dir, load.componentCode);
    const recovery = this.storage.read(file);
    const id = ++this.next;
    return {
      copy: { id, file, project: load.project, revision: recovery?.revision },
      payload: { ...load, previewId: id, recovery },
    };
  }

  private copies(): Copy[] {
    return [...(this.snapshot ? [this.snapshot] : []), ...this.drafts.values()];
  }

  beginSnapshot(id: unknown, frame: unknown): boolean {
    const copy = this.copies().find((c) => c.id === id);
    if (!copy || (copy === this.snapshot && copy.frame !== undefined)) return false;
    if (
      typeof frame !== "number" ||
      !Number.isSafeInteger(frame) ||
      frame < 0 ||
      frame >= projectLength(copy.project)
    )
      return false;
    const state = this.storage.read(copy.file);
    if (state?.unknown === 2 || state?.revision !== copy.revision) return false;
    copy.frame = frame;
    return true;
  }

  endSnapshot(id: unknown): void {
    if (this.snapshot?.id === id) this.snapshot = undefined;
    for (const [version, copy] of this.drafts) if (copy.id === id) this.endDraft(version);
  }

  /** A queued reload may already have been superseded before its first frame reaches main. */
  beginPreview(id: unknown, revision?: unknown): boolean {
    const c = this.current;
    if (!c || c.id !== id || c.recovery?.revision !== revision || c.recovery?.unknown === 2)
      return false;
    this.drawing = c;
    return true;
  }

  slow(id: unknown, value: unknown): void {
    const copy = this.copies().find((c) => c.frame !== undefined && c.id === id);
    const target = copy ?? this.drawing;
    if (!target || target.id !== id) return;
    const draw = value && jsonBytes(value, 2048) <= 2048 ? Draw.safeParse(value).data : undefined;
    // a snapshot draws the one frame it began with, a draft's version any
    const other = copy && copy === this.snapshot && draw?.frame !== copy.frame;
    target.draw = other ? undefined : draw;
  }

  lost(): void {
    const drafts = [...this.drafts].filter(([, c]) => c.frame !== undefined);
    const named = drafts.filter(([, c]) => c.draw);
    // A snapshot can start while Preview is still drawing in the same renderer.
    const clues = [this.drawing, this.snapshot].flatMap((load) => {
      const draw = load?.draw && verifiedDraw(load.project, load.draw);
      return draw ? [{ file: load.file, draw }] : [];
    });
    // The page can also go as a draft's files arrive in it, or as its worker ends.
    const near =
      drafts.length < this.drafts.size || performance.now() - this.draftEnded < DRAFT_AFTERMATH_MS;
    if (named.length > 0) {
      // The Preview may have been drawing too, but if it lost the page it does so again on its own,
      // and is recorded then.
      for (const [, c] of named) this.crashed.add(drawingOf(c));
    } else if (clues.length > 0) {
      for (const { file, draw } of clues) this.storage.lost(file, draw, true);
    } else if (drafts.length > 0) {
      // Without a clue it was the draft: Current draws what the Preview does.
      const [, c] =
        drafts.find(([version]) => version === "draft") ?? (near ? [] : (drafts[0] ?? []));
      if (c) this.crashed.add(drawingOf(c));
    } else if (this.snapshot?.frame !== undefined) {
      this.storage.lost(this.snapshot.file, undefined, true);
    } else if (this.current && !near) {
      this.storage.lost(this.current.file, undefined, true);
    }
    this.clear();
  }

  clear(): void {
    this.current = undefined;
    this.drawing = undefined;
    this.snapshot = undefined;
    this.drafts.clear();
    this.asked.clear();
    this.draftEnded = Number.NEGATIVE_INFINITY;
  }

  refresh(name: string | null, requested = false): void {
    const c = this.current;
    if (!c || (name !== null && name !== c.file)) return;
    const state = this.storage.read(c.file);
    // A missing file is not a retry. A host's first unidentified loss is only a counter:
    // don't restart the editor's worker to draw the same frame again.
    if (!state || state.revision === c.recovery?.revision) return;
    const held = (s?: RenderState) => s?.unknown === 2 || !!s?.crashes.length;
    if (!requested && !held(state) && !held(c.recovery)) return;
    this.drawing = undefined;
    c.draw = undefined;
    c.recovery = state;
    this.publish(c.id, state);
  }

  retry(id: unknown, revision: unknown, clip: unknown): boolean {
    const c = this.current;
    if (!c || c.id !== id || c.recovery?.revision !== revision) return false;
    let component: string | null | undefined;
    const watchdogOnly = typeof clip === "object" && clip !== null;
    if (watchdogOnly) {
      const { data } = Timeout.safeParse(clip);
      if (!data || !retryTarget(c.project, new Set([data.timedOut]))) return false;
    } else if (typeof revision !== "string") return false;
    else if (clip === null) component = null;
    else if (clip !== undefined) {
      if (typeof clip !== "string") return false;
      const match = disabledClips(c.project, this.storage.read(c.file)).find(
        ({ error }) => error.clipId === clip,
      );
      if (!match) return false;
      component = match.error.component;
    }
    const next = this.storage.retry(c.file, c.recovery?.revision, component, watchdogOnly);
    this.refresh(c.file, watchdogOnly);
    return next !== undefined;
  }
}
