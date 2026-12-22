/** `kinetic import`: what it does and what it prints. The import itself: import-files.ts. */
import { realpath } from "node:fs/promises";
import {
  dotted,
  fileNamed,
  joined,
  named,
  oneLine,
  quoted,
  type Sentence,
  say,
} from "@kinetic/engine";
import { createOperationContext, type OperationCall, type Refusal } from "@kinetic/project";
import {
  type AgentAccessCategory,
  agentAccess,
  type StoredSettings,
} from "../shared/agent-access.js";
import { DraftError, draftRefusal, readDraft } from "./agent-drafts.js";
import { type BroughtIn, bringIn, namedFiles } from "./agent-import.js";
import { NO_REQUEST, workModeOf } from "./agent-work-mode.js";
import { type ApplyResult, applyCalls, type SeenCheck } from "./cli-apply.js";
import { importFiles } from "./import-files.js";
import { assetOf } from "./mcp/tools/import.js";

/** Who a person's import is noted as, like `kinetic apply` for a batch without `--as`. */
const NO_AGENT = "kinetic import";

type Done = BroughtIn & { snapshot?: Snapshot };
type Failed = Extract<BroughtIn, { ok: false }>;
type Snapshot = Extract<ApplyResult, { ok: true }>["snapshot"];

/** It only adds, so what changed since a read of the project can't be written over.
    shortcut: `--request`'s record of what the request has seen (agent-requests.ts) doesn't learn of
    the import, so its next `apply` counts the assets as others'; note it there if agents stumble. */
const ADDS_ONLY: SeenCheck = {
  unseen: () => ({ changed: [], unshown: [] }),
  refusal: () => {
    throw new Error("an import replaced a value");
  },
  writing: () => {},
};

/** `files`: full paths. `agent`: none when a person named the files, who is asked nothing. */
export async function runImport(
  given: string,
  files: string[],
  o: {
    agent?: {
      name: string;
      request?: string;
      draft: boolean;
      stored(): Promise<StoredSettings>;
    };
    signal: AbortSignal;
    progress(done: number, total: number): void;
  },
): Promise<Done> {
  const { agent, signal, progress } = o;
  let snapshot: Snapshot;
  const save = async (
    dir: string,
    calls: readonly OperationCall[],
    more: Parameters<typeof applyCalls>[5],
  ): Promise<ApplyResult> => {
    const r = await applyCalls(dir, calls, createOperationContext(), {}, signal, {
      seen: ADDS_ONLY,
      ...more,
    }).catch((e: unknown): ApplyResult => {
      // stopped while it waited for another Kinetic's write
      if (signal.aborted && e === signal.reason)
        return { ok: false, refusal: { index: null, type: null, at: "", ...STOPPED } };
      throw e;
    });
    if (r.ok) snapshot = r.snapshot;
    return r;
  };
  if (!agent) {
    let saved = false;
    const r = await importFiles({
      dir: given,
      files,
      signal,
      progress,
      async write(calls) {
        const w = await save(given, calls, { agent: NO_AGENT });
        if (!w.ok) return w.refusal;
        saved = w.written;
        return null;
      },
    });
    if (r.ok) return { ...r, saved, ...(snapshot ? { snapshot } : {}) };
    return { ...r, whole: !r.refused.some((f) => f.refusal === r.refusal) };
  }

  const none = (refusal: Refusal): Failed => ({ ok: false, refusal, refused: [], whole: true });
  // the links are followed from the folder's real path; importFiles says why when it has none
  const dir = await realpath(given).catch(() => given);
  const key = agent.request === undefined ? undefined : { agent: agent.name, id: agent.request };
  let revision: string | null = null;
  try {
    revision = (key && (await readDraft(dir, key))?.revision) ?? null;
  } catch (e) {
    if (e instanceof DraftError) return none(draftRefusal(e.code));
    throw e;
  }
  const stored = await agent.stored();
  const mode = workModeOf({
    ...(agent.draft ? { asked: "draft" } : {}),
    stored,
    ...(revision === null ? {} : { bound: "draft" }),
  });
  if ("code" in mode) return none(mode);
  if (mode.mode === "draft" && !key) return none(NO_REQUEST);

  const may = agentAccess(["outsideFiles"], stored);
  const { given: ready, refused } = await namedFiles(
    dir,
    files,
    () => (may.access === "allowed" ? null : may.refusal),
    given,
  );
  if (ready.length === 0) return { ...none(noneOf(refused)), refused, whole: false };
  const needs: AgentAccessCategory[] = ready.some((f) => f.place !== null)
    ? ["editing", "outsideFiles"]
    : ["editing"];
  const still = async () => {
    const now = agentAccess(needs, await agent.stored());
    return now.access === "allowed" ? null : now.refusal;
  };
  const r = await bringIn({
    project: dir,
    given: ready,
    signal,
    progress,
    still,
    ...(mode.mode === "draft" && key ? { draft: { key, revision } } : {}),
    write: (calls) =>
      save(dir, calls, {
        agent: agent.name,
        allowed: still,
        ...(agent.request === undefined ? {} : { request: agent.request }),
      }),
  });
  const all = { ...r, refused: [...refused, ...r.refused] };
  if (all.ok) return { ...all, ...(snapshot ? { snapshot } : {}) };
  return all.whole ? all : { ...all, refusal: noneOf(all.refused) };
}

const STOPPED: Refusal = { code: "import.canceled", message: say`The import was canceled.` };

function noneOf(refused: BroughtIn["refused"]): Refusal {
  const [first] = refused;
  if (first && refused.every((r) => r.refusal === first.refusal)) return first.refusal;
  const message = say`None of the ${refused.length} files could be imported.`;
  return { code: "import.none", message };
}

const draftNote = (r: Done): Sentence | undefined =>
  r.ok && r.draft
    ? say`The files are in the project's folder, but their assets are in this request's draft, which the user reviews in Kinetic: Edit > Review Agent Drafts.`
    : undefined;

/** What `--json` prints beside the common fields. */
export function importJson(r: Done) {
  const note = draftNote(r);
  return {
    ok: r.ok && r.refused.length === 0,
    problems: [],
    clipErrors: [],
    written: r.ok && r.saved,
    assets: (r.ok ? r.files : []).map((f) => {
      const { already_there: alreadyThere, from_file: fromFile, ...asset } = assetOf(f);
      return { ...asset, alreadyThere, fromFile };
    }),
    refusedFiles: r.refused.map(({ file, refusal }) => {
      const { code, message, fix } = refusal;
      return { file, code, message, ...(fix ? { fix } : {}) };
    }),
    snapshot: r.snapshot ?? null,
    ...(r.ok && r.draft ? { draft: r.draft } : {}),
    ...(note ? { note } : {}),
  };
}

/** The text output: `done` for stdout, `refused` for stderr. */
export function importText(r: Done): { done?: Sentence; refused?: Sentence } {
  const done = (r.ok ? r.files : []).flatMap((f) => {
    const a = assetOf(f);
    const facts =
      a.width !== undefined
        ? say`, ${a.width} x ${a.height ?? 0}`
        : a.seconds !== undefined
          ? say`, ${a.seconds} s`
          : "";
    const what = f.already ? say`Already there: ` : say`Imported `;
    return [
      say`${what}${fileNamed(f.path)} (${named(a.kind)}${facts}), asset ${quoted(a.id)}`,
      ...(a.note ? [say`  ${quoted(a.note)}`] : []),
    ];
  });
  const note = draftNote(r);
  if (note) done.push(note);
  if (r.snapshot && "path" in r.snapshot)
    done.push(say`Snapshot before the change: ${fileNamed(r.snapshot.path)}`);
  const lines = r.refused.map(({ file, refusal }) => {
    const { code, message, fix } = refusal;
    return oneLine(say`${fileNamed(file)}: ${message}${fix ? say` ${fix}` : ""} (${dotted(code)})`);
  });
  if (!r.ok) {
    if (r.whole) lines.push(oneLine(say`${r.refusal.message} (${dotted(r.refusal.code)})`));
    lines.push(say`Nothing was imported.`);
  }
  return {
    ...(done.length > 0 ? { done: joined(done, "\n") } : {}),
    ...(lines.length > 0 ? { refused: joined(lines, "\n") } : {}),
  };
}
