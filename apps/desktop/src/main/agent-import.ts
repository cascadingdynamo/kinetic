/** What an agent's import does the same way over MCP (mcp/powers.ts) and from the command line
    (cli-import.ts): which of the files it named may come in, and one change or draft with them. */
import { resolve } from "node:path";
import { type Sentence, say } from "@kinetic/engine";
import {
  createOperationContext,
  isRefusal,
  type OperationCall,
  type Refusal,
} from "@kinetic/project";
import { DraftError, type DraftKey, draftRefusal, readDraft } from "./agent-drafts.js";
import type { ApplyResult } from "./cli-apply.js";
import { readDraftView, readViewOf } from "./draft-view.js";
import {
  type ImportedFile,
  type ImportOptions,
  importFiles,
  type RefusedFile,
} from "./import-files.js";
import { asarRefused } from "./mcp/projects.js";
import { systemPath } from "./mcp/system-path.js";
import { writeDocumentOf } from "./project-write.js";
import { wayOut } from "./way-out.js";

const BAD_PATH: Refusal & { fix: Sentence } = {
  code: "import.badPath",
  message: say`One of \`files\` holds a NUL character: a path must have none.`,
  field: "files",
  fix: say`Give its path without that character.`,
};

/** A file an agent named. `place`: where it is when that is outside the project, else null. */
export interface NamedFile {
  file: string;
  full: string;
  place: string | null;
}

/** `files`, each with its place, and those that can't come in. Told by the text and the links inside
    the project: before the yes nobody looks at a place outside it, and no answer says anything about
    what is there. `outside`: why a file outside may not come in; null when it may, or can be asked
    about. `also`: another name of the project's folder (`wayOut`). */
export async function namedFiles(
  project: string,
  files: readonly string[],
  outside: (file: string) => Refusal | null,
  also = project,
): Promise<{ given: NamedFile[]; refused: RefusedFile[] }> {
  const refused: RefusedFile[] = [];
  const given: NamedFile[] = [];
  for (const [index, file] of files.entries()) {
    if (file.includes("\0")) {
      refused.push({ file, index, refusal: BAD_PATH });
      continue;
    }
    const full = systemPath(resolve(project, file));
    const out = await wayOut(project, full, { also }).catch(asarRefused("files"));
    if (isRefusal(out)) {
      refused.push({ file, index, refusal: out });
      continue;
    }
    const no = out === null ? null : outside(file);
    if (no) refused.push({ file, index, refusal: no });
    else given.push({ file, full, place: out === null ? null : systemPath(out) });
  }
  return { given, refused };
}

export type BroughtIn =
  | { ok: true; files: ImportedFile[]; refused: RefusedFile[]; saved: boolean; draft?: string }
  /** Nothing came in. `whole`: `refusal` stopped them all, and isn't one file's. */
  | { ok: false; refusal: Refusal; refused: RefusedFile[]; whole: boolean };

/** Imports `given` as one change. */
export async function bringIn(o: {
  project: string;
  given: readonly NamedFile[];
  signal?: AbortSignal;
  progress?: ImportOptions["progress"];
  /** Writes to the project itself, asking `still` under its lock. */
  write(calls: OperationCall[]): Promise<ApplyResult>;
  /** Whether the user still allows it, asked again when the change is saved. */
  still(): Promise<Refusal | null>;
  /** Stage in this request's draft (#401) in place of `write`. `revision`: its version now. */
  draft?: { key: DraftKey; revision: string | null };
}): Promise<BroughtIn> {
  const { project, given, still } = o;
  let saved = false;
  let draft = o.draft?.revision;
  const write: ImportOptions["write"] = async (calls) => {
    const r = await o.write(calls);
    if (!r.ok) return r.refusal;
    saved = r.written;
    return null;
  };
  const drafting = (key: DraftKey): Pick<ImportOptions, "write" | "drafted"> => ({
    async write(calls) {
      // the last refusal the settings gave while the draft was saved
      let no: Refusal | null = null;
      try {
        // read again: copying can take long, and the project may have changed meanwhile
        const now = await readDraft(project, key);
        const ctx = createOperationContext();
        const open = await readDraftView(project, key, now?.revision ?? null, ctx);
        const r = await open.stage(calls, {
          allowed: async () => {
            no = await still();
            return no === null;
          },
        });
        if ("problem" in r) return r.refusal;
        draft = r.revision;
        return null;
      } catch (e) {
        if (!(e instanceof DraftError)) throw e;
        return (e.code === "denied" && no) || draftRefusal(e.code);
      }
    },
    async drafted() {
      try {
        const now = await readViewOf(project, key);
        if (!now) return undefined;
        const assets = writeDocumentOf(now.bytes)?.assets;
        return Array.isArray(assets) ? assets : [];
      } catch (e) {
        if (e instanceof DraftError) return null;
        throw e;
      }
    },
  });
  const r = await importFiles({
    dir: project,
    files: given.map((g) => g.full),
    places: given.map((g) => g.place),
    ...(o.signal ? { signal: o.signal } : {}),
    ...(o.progress ? { progress: o.progress } : {}),
    ...(o.draft ? drafting(o.draft.key) : { write }),
  });
  // as the agent named each; two names may lead to one file
  const named = <T extends { file: string; index: number }>(f: T): T => ({
    ...f,
    file: given[f.index]?.file ?? f.file,
  });
  const refused = r.refused.map(named);
  if (r.ok)
    return { ok: true, files: r.files.map(named), refused, saved, ...(draft ? { draft } : {}) };
  const whole = r.refusal.code !== "import.none" && !r.refused.some((f) => f.refusal === r.refusal);
  return { ok: false, refusal: r.refusal, refused, whole };
}
