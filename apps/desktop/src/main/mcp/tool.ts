/**
 * What an agent tool declares (ADR 0017). The wrapper (run-tool.ts) checks the input and asks the
 * gate before `run`, so a handler has no input or access check of its own. What changes or exports
 * a project reaches a handler only as a `Power` in `context.can`, and only once its category is
 * allowed: an arch rule keeps tools from importing those functions themselves.
 */
import type { Sentence } from "@kinetic/engine";
import type {
  ChangeResult,
  OperationCall,
  OperationContext,
  Refusal,
  Touched,
} from "@kinetic/project";
import type { z } from "zod";
import type { AccessRefusal, AgentAccessCategory } from "../../shared/agent-access.js";
import type { DraftKey } from "../agent-drafts.js";
import type { getSetting, listSettings, SettingChange, SettingWritten } from "../agent-settings.js";
import type { WorkMode } from "../agent-work-mode.js";
import type { ApplyResult, applyCalls, Unseen } from "../cli-apply.js";
import type { soundFacts } from "../export-checks.js";
import type { ImportedFile, RefusedFile } from "../import-files.js";
import type { LoadedProject } from "../project-folder.js";
import type { FullPairs, NoFullPairs, RenderHost } from "../render-host.js";
import type { Approval } from "./approval.js";
import type { InputEvidence } from "./input-evidence.js";

/** The one tool whose input decides its access: the setting it changes has a level of its own. */
export const SET_SETTING = "set_setting";

/** One thing a power is about to do: a new object each time it is used, the same one when the
    write asks again about it. */
export interface Action {
  /**
   * Works out what Ask First asks: `wants`, the end of Kinetic's sentence ("remove 1 clip in
   * …"), and `exact`, everything that makes it this action, the project's revision too. Or the
   * refusal it would end in anyway. The agent is given none of it. Left out, by a dry run: it is
   * never asked about, so it needs Allowed.
   */
  ask?(): Promise<Refusal | { wants: string; exact: unknown }>;
}

/** What a power checks with, right before it acts. */
export interface Asked {
  /** The categories the call needs, none of them Blocked: the tool's own, then `also`'s. */
  categories: readonly AgentAccessCategory[];
  /**
   * Whether the call may do this now: its end, then the user's setting as it is now, then the one
   * Allow Once the call may have come with. Null: it may. A power gets a yes nowhere else. Once it
   * said yes to anything it puts no question any more, so never under the write lock.
   */
  allowed(action: Action): Promise<Refusal | null>;
  /** Why the call goes on without `also`'s category (`also.partly`): the refusal of each part that
      needs it. */
  without?: AccessRefusal;
  /** Aborts when the call is stopped, and when it ends. */
  signal: AbortSignal;
  /** Only for `set_setting`, whose setting decides: no category is asked before it. */
  setting?: {
    /** The one Allow Once the call came with: what makes the write checks it itself. */
    approval: Approval | null;
    /** Puts Kinetic's question, once what the approval must be for is known, and gives what the
        power returns meanwhile; null when the client can show none. */
    question(what: { wants: string; exact: unknown }): Refusal | null;
  };
}

/** An edit a draft took in place of the project (#401), told as a direct one is (`ApplyResult`).
    `draft`: the draft's version, null after a dry run and while it has no edits. `wouldWrite`:
    whether the calls change anything in the draft. */
export interface Drafted {
  ok: true;
  written: false;
  draft: string | null;
  result: ChangeResult;
  wouldWrite: boolean;
}

/** What an import brought in, with each file as the agent named it. */
export interface Imported {
  files: ImportedFile[];
  refused: RefusedFile[];
  /** The project was changed. */
  saved: boolean;
  /** The request's draft, when the assets are in one (#401): its version. */
  draft?: string;
}

/** What each category lets a tool do. Both look at the paths again, follow the links as they are
    now, ask again (`Asked`), and stop with the call (a write that has started ends whole). */
export interface Powers extends Record<Exclude<AgentAccessCategory, "outsideFiles">, unknown> {
  /** Runs the calls on the project in `dir` as one change by this client's agent (`applyCalls`),
      after the edits that came before it, unless they would replace something it hasn't seen. */
  editing(
    dir: string,
    calls: readonly OperationCall[],
    operations: OperationContext,
    /** `readId`: the agent's newest, which says what it has seen. `request`: any text, the same
        for every edit that History undoes as one. `mode`: what the agent asks for (#401). */
    o: { readId: string | undefined; mode?: WorkMode } & Pick<
      NonNullable<Parameters<typeof applyCalls>[5]>,
      "label" | "dryRun" | "request"
    >,
  ): Promise<ApplyResult | Drafted>;
  /** Brings files into the project in `dir` as one change by this client's agent, or into the
      request's draft; a tool gets it by `power`. A file outside the project's folder needs that
      category too, and nobody looks at one before the user's yes. Files that can't come in are
      `refused`; a refusal when none did. `fonts`: starter fonts of Kinetic's to add too, by name. */
  importing(
    dir: string,
    files: readonly string[],
    /** `request`, `mode`: as `editing` takes them. */
    o: {
      request: string;
      fonts?: readonly string[];
      mode?: WorkMode;
      onProgress?: (done: number, total: number) => void;
    },
  ): Promise<Imported | (Refusal & { fix?: Sentence; wrong?: Sentence[] })>;
  /** Exports the project in `dir` to `outFile`: a new file, or with `overwrite` a video this server
      made, inside the project's folder unless the user also allows files outside it. */
  exporting(
    dir: string,
    outFile: string,
    o: {
      overwrite?: boolean;
      onProgress?: (done: number, total: number) => void;
      compareFrames?: readonly number[];
      range?: { from_frame?: number | undefined; to_frame?: number | undefined };
    },
  ): Promise<
    | Refusal
    | ({
        seconds: number;
        /** The project's frames the file holds, when a range was asked for. */
        range?: { first: number; last: number };
        warnings: string[];
        comparisonId?: string | null;
        /** Why `look` can't show parts of the comparison at full size. */
        noFull?: NoFullPairs;
        /** What was mixed into it and what was read back; null: it has no sound track. */
        sound: ReturnType<typeof soundFacts>;
      } & Omit<Awaited<ReturnType<RenderHost["exportMp4"]>>, "comparison" | "full" | "sound">)
  >;
  /** Stores a setting's value, or removes it (null), as the setting's own level and, for one kept
      in project.json, the editing category allow. That one is an edit: after the edits before it,
      and only with what the agent has seen. `project`: as the input names it. */
  setting(
    id: string,
    change: SettingChange,
    o: {
      project: string | undefined;
      readId: string | undefined;
      request: string | undefined;
    },
  ): Promise<Refusal | SettingWritten>;
}

/** Kinetic's settings as agents may read them (agent-settings.ts): `dir` for those kept per
    project. */
export interface SettingsReader {
  list(dir?: string): ReturnType<typeof listSettings>;
  get(id: string, dir?: string): ReturnType<typeof getSetting>;
}

/** One chain of reads, as it was at `seq`. */
export interface Chain extends Unseen {
  seq: number;
  /** The revision its reads showed. */
  at: string;
  /** The bundle and asset metadata observed alongside `at`, only while the read is kept. */
  inputs?: InputEvidence;
  /** The last revision in which nothing was unseen for it, or `NO_STATE` (seen.ts). */
  state: string;
  /** Started without an id: what it was never shown (`unshown`) counts once the server knows of an
      older session. */
  rootless: boolean;
  /** Started from an id of an earlier server: `changed` also holds what is only different from what
      that one showed. */
  earlier?: true;
}

/** A picture of one finished export. The counts cover the whole video. */
export interface ExportComparison {
  png: Uint8Array;
  frames: readonly number[];
  /** The project's frames exported, when a range was asked for. */
  range?: { first: number; last: number };
  fps: number;
  projectRevision: string;
  componentCode: string | null;
  clipErrors: number;
  problems: number;
  /** For parts at full size. Only the server's latest comparison that has them keeps them. */
  full: FullPairs | NoFullPairs;
  /** The project as exported, without its files: what a job of the render window is about. */
  loaded: LoadedProject;
}

/** The record of what agents were shown of one project (seen.ts), for a tool that shows more. */
export interface Reads {
  comparison(id: string): ExportComparison | undefined;
  /** Is in every id and cursor this server gives, and in no other's. */
  readonly mark: string;
  /**
   * Reads the project with `load` and opens the chain `readId` goes on (a new one without an id), as
   * of that very read. `chain` is null when project.json can't be read as a project; `known` is
   * false for an id the server doesn't have, and `restarted` true for one of an earlier server.
   * A refusal for another project's id.
   */
  snapshot<T extends { bytes: Buffer | null }>(
    readId: string | undefined,
    load: () => Promise<T>,
  ): Promise<
    | { loaded: T; chain: Chain | null; unseen: Unseen; known: boolean; restarted: boolean }
    | (Refusal & { fix: Sentence })
  >;
  /** project.json as `readId` last showed it, only for an id this server gave and while those bytes
      are kept. It opens nothing: showing it counts as no read. */
  seenBy(readId: string): Promise<Buffer | (Refusal & { fix: Sentence })>;
  inputsAt(readId: string): InputEvidence | undefined;
  /** New ids for the pages of one find on `chain`, which read `bytes`: each adds what its page
      showed to the last. */
  found(chain: Chain, bytes: Buffer, pages: readonly (readonly Touched[])[]): Promise<string[]>;
  /** A new id for a find of `key`'s draft at `revision`, which counts for that draft alone. */
  draftFound(key: DraftKey, revision: string, inputs: InputEvidence): string;
}

/** What a read for one request looks at (#401): its draft once it has one, as the author sees it
    (`bytes`, a project.json), else the project, where its draft would start. `projectChanged`: the
    project isn't as it was when the draft began. */
export type ReadView =
  | { draft: null }
  | { draft: { key: DraftKey; revision: string; bytes: Buffer; projectChanged: boolean } };

/** What a handler gets beside its input. */
export interface ToolContext {
  /** The reachable project the input names, or the only one (`resolveProject`). */
  project(given?: string): Promise<string | Refusal>;
  /** Whether `file` (from the project in `dir`, or in full) lies outside it: told without a look at
      what is there (`wayOut`). */
  isOutside(dir: string, file: string): Promise<boolean>;
  /** What agents have been shown of the project in `dir`. */
  reads(dir: string): Reads;
  /** What a read for the agent's `request` in `dir` looks at; the project without one. Only the
      server decides it (powers.ts). */
  view?(
    dir: string,
    request: string | undefined,
  ): Promise<ReadView | (Refusal & { fix?: Sentence })>;
  settings: SettingsReader;
  /** Who the client says it is: a label for History, never a permission. */
  agent: `agent:${string}`;
  /** Aborts when the client cancels the call or goes away, and once the call has ended. */
  signal: AbortSignal;
  /** The hidden render window, started on first need and kept. It only looks. */
  renderer(): Promise<
    Pick<RenderHost, "inspect" | "renderFrame" | "checkFrames" | "strip" | "componentTable">
  >;
  /** Gives the agent this picture (PNG) before the answer's text. Only for a tool that declares
      `picture`. */
  show(png: Uint8Array): void;
  /** More programs want to run than the computer has cores, so a time measured now says little. */
  busy?: () => boolean;
  /** Tells the client how far the call is; none when it didn't ask to be told. */
  progress?: (done: number, total: number) => void;
  /** What the tool's category allows, once the user's setting did. Empty for a tool that only
      reads; only `setting` when `access` gave null. */
  can: Readonly<Partial<Powers>>;
}

export interface ToolDeclaration<I extends z.ZodObject, O extends z.ZodObject> {
  /** Kinetic's own: bare (`find`). An extension's: `<owner>.<name>`. */
  name: string;
  /** `kinetic`, or the extension's id: set by whoever loads the extension, never by its tool. */
  owner: string;
  /** What it is for, and what it works on: no two tools have both the same. */
  purpose: string;
  resource: string;
  /**
   * The category that must allow it, or that it only reads. A function only for `set_setting`,
   * where the setting decides: null means that no category covers this input and the code the
   * handler calls asks instead.
   */
  access: AgentAccessCategory | "reads" | ((input: z.output<I>) => AgentAccessCategory | null);
  /** A second category, which `access` can't give: it counts when `when` says so of the input, and
      both must allow the call then, as one answer. The first always counts. */
  also?: {
    category: AgentAccessCategory;
    when(input: z.output<I>, context: Pick<ToolContext, "project" | "isOutside">): Promise<boolean>;
    /** Only a part of the call may need it. Where the user can't allow it here, the rest goes on
        without it and the power refuses that part (`Asked.without`). */
    partly?: true;
  };
  /** The power it gets in place of the one named like its category. */
  power?: "importing";
  /** What the agent reads to choose it. */
  description: string;
  /** Strict (`z.strictObject`), every member described. */
  input: I;
  output: O;
  /** MCP's hints to the client. Not the gate. */
  hints: { readOnly: boolean; destructive: boolean };
  /** It answers with a picture (`context.show`). Its answer then follows only as text, because a
      client may drop the picture when the same comes as structured data (the MCP design, T2). */
  picture?: true;
  /** An input it takes: shown with every refused one. */
  example: z.input<I>;
  /** Its eval tasks, by name (`evals/mcp/load-task.ts`). */
  evals: readonly string[];
  run(input: z.output<I>, context: ToolContext): Promise<z.output<O> | Refusal>;
}

export type Tool = ToolDeclaration<z.ZodObject, z.ZodObject>;

/** What the server tells a client of `tool`, for its own questions. Never the gate. */
export const annotationsOf = ({ hints }: Pick<Tool, "hints">) => ({
  readOnlyHint: hints.readOnly,
  destructiveHint: hints.destructive,
  // a client takes true when it is left out. No tool reaches past the user's own folders, and the
  // render window blocks the network; one that does needs a hint of its own
  openWorldHint: false,
});

/** Types `run` and `access` by the tool's own schemas. The rules are checked by `registerTool`. */
export function defineTool<I extends z.ZodObject, O extends z.ZodObject>(
  tool: ToolDeclaration<I, O>,
): Tool {
  return tool as unknown as Tool;
}
