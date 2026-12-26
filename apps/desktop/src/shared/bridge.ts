/**
 * The UI's bridge to the main process: `window.kinetic`, exposed by the preload. It grows by one
 * namespace per feature; main implements each, the UI only calls. Shared by main, preload and UI,
 * so it holds types only (no Node, no electron).
 */

import type {
  HeldBack,
  OperationCall,
  Problem,
  ProjectDoc,
  Refusal,
  Touched,
  ZoneSet,
} from "@kinetic/project";
import type { CrashReport, CrashSummary } from "../diagnostics/index.js";
import type { ComponentInfo } from "../worker/describe-components.js";
import type { DiagMessage, DrawNotice, LoadAsset, LoadPayload } from "../worker/protocol.js";
import type { CodeAnswer, CodeChange, CodeFile } from "./code-files.js";
import type {
  ExportAsk,
  ExportOpened,
  ExportPlace,
  ExportRoom,
  ExportStart,
  ExportState,
} from "./exports.js";
import type { FrameAnswer, FrameAsk, FrameCopied } from "./frames.js";
import type { ImportAnswer, ImportSource, ImportWrite, Relink, ShownJob } from "./imports.js";
import type { MachineFacts } from "./machine-facts.js";
import type { Notice } from "./notices.js";
import type { OutputEntry } from "./output-entry.js";
import type { OpenCause } from "./project-error.js";
import type { ProjectWriteProblem } from "./project-write.js";
import type { RenderState } from "./render-recovery.js";
import type { SafeZoneResult, SafeZoneSource } from "./safe-zone-files.js";
import type {
  ImportPlan,
  ImportResult,
  PreviousValue,
  SettingsFileProblem,
} from "./settings-transfer.js";
import type { SoundCheck } from "./sound-check.js";
import type { SoundPiece } from "./sound-piece.js";
import type { AppState } from "./state-schema.js";
import type { SystemMenu } from "./system-menu.js";
import type { CreateResult, NewProjectRequest, TemplateDef } from "./templates/index.js";
import type { CheckResult, UpdateNotice } from "./update-notice.js";
import type { SavedPlace, WindowDisplay, WindowSpec } from "./windows.js";

/** What main sends the UI when a project opens, reloads or disappears. */
/** project.json's bytes before and after a write, as SHA-256 hex (main keeps the bytes). */
export interface ProjectWriteExact {
  before: string;
  after: string;
}

/** Who asked for a change to the project (spec §4.3): the history's `ChangeBy` (change-by.ts):
    you, an agent by its name, another program, or an extension by its owner id. */
export type ProjectChangeBy = "you" | "outside" | `agent:${string}` | `extension:${string}`;

/** A starter font's path in the project (`project.copyStarterFont`), or why it isn't there:
    `notFolder` for a link or a file where assets/fonts should be, `closed` for a project closed
    meanwhile. `code` is the system's, for the log. */
export type StarterFontAnswer =
  | { path: string }
  | { problem: "diskFull" | "readOnly" | "notFolder" | "closed" | "failed"; code?: string };

/** What a batch carries besides its calls (`project.applyBatch`). */
export interface ProjectBatchMeta {
  by: ProjectChangeBy;
  /** Whether it is a change, or the undo or redo of one (for crash reports). */
  step?: "change" | "undo" | "redo";
  /** A kept change written by Retry Save (or before an Undo, Redo or the next change): as an
      undo, refused (`changedOutside`) when it would write over another program's save the page
      hadn't heard of, so the page hears it first and asks. */
  retry?: boolean;
  /** From an earlier answer: undo byte for byte while project.json is as that write left it. */
  exact?: ProjectWriteExact;
  /** The ids the page made running the batch on its own copy, in order: main's write makes the
      same ones, so the page shows what main wrote. */
  ids?: string[];
  /** Everyone whose changes an undo of both tracks takes back (for crash reports); `by` is the
      latest of them. */
  authors?: ProjectChangeBy[];
  /** The last write number the page has heard of (its own answers and `project:outside`): an
      undo or redo is refused (`changedOutside`) when another program saved the same values
      after it, so the page records that save first and asks. */
  heard?: number;
  /** An agent's draft the creator accepts (#401): main checks it again under the write lock. */
  draft?: DraftAcceptance;
}

/** The creator's answer for one change of a draft under review (#401): null keeps the default (a
    clean change goes in, a conflict keeps the current value), "skip" leaves it out, and a
    conflict's `field` as review showed it takes the proposed value. */
export type DraftChoice = null | "skip" | DraftField;
export interface DraftField {
  clip?: string;
  path: (string | number)[];
  current: unknown;
  proposed: unknown;
}
/** Which draft the creator accepts, with what they reviewed: main writes it only while the draft
    and project.json are still as reviewed (`ProjectBatchMeta.draft`). */
export interface DraftAcceptance {
  agent: string;
  id: string;
  /** The draft's version and project.json's hash the review was made on. */
  revision: string;
  project: string;
  choices: DraftChoice[];
  /** The review showed that an earlier acceptance was interrupted. */
  interrupted?: true;
}
/** A pending draft of the open project, or one Kinetic can't read. */
export type DraftSummary =
  /** `saved`: when its file was last written, in ms: tells two drafts of one agent apart. */
  | { agent: string; id: string; revision: string; saved: number }
  | { problem: string /** its file name in the drafts folder, to discard it by */; file: string };
export type DraftChange =
  | { status: "selected"; field?: DraftField }
  | { status: "unchanged" | "skipped" }
  /** `needs`: the change left out before it that alone keeps it out. Absent when there is none
      such, or when the time to look for it ran out. `held`: the clip and value it depends on, and
      the changes left out, by index, or the creator's edits that hold it back by themselves; none
      when that can't be told. `HeldBack` has an example of each. */
  | { status: "blocked"; reason: string; needs?: number; held?: HeldBack }
  | { status: "conflict"; field: DraftField };
/** `item`, with the code "project.asar": the file or folder to rename. */
export type DraftRefusal = ShownRefusal & { item?: string };
/** A draft replayed on the project as it is now, with the creator's choices. */
export interface DraftReview {
  revision: string;
  project: string;
  /** Which of the component tables of this run it was made with: another number, another table. */
  components: number;
  interrupted: boolean;
  /** The interrupted acceptance did write project.json; only its History entry is missing. */
  applied: boolean;
  /** Interrupted, and project.json changed since: its changes may be in it, or not. */
  maybeApplied: boolean;
  /** Each call the agent proposed, in order, and what review makes of it. `names`: what it refers
      to as the draft had it before that call (`namesBefore`), for what the project hasn't got, with its `settings`, the `key` the call
      changes and how many `clips` its track has. */
  steps: { call: OperationCall; change: DraftChange; names?: unknown }[];
  /** What accepting writes, as one batch, and the ids it makes. */
  calls: OperationCall[];
  ids: string[];
}
/** What the review's picture shows: the project as it is, or as accepting would leave it. */
export type DraftVersion = "current" | "draft";
/** A version of a reviewed draft to draw, and what it was made of, as in `DraftReview`. */
export interface DraftPreview {
  revision: string;
  project: string;
  components: number;
  /** Null when it can't be drawn: `problem` says why. */
  load: LoadPayload | null;
  problem?: string;
  /** Null as well: drawing the same crashed the page before. */
  crashed?: true;
}

/** Main's answer to a batch: the undo calls (reverse order), the values it touched, and, when it
    was written, its number within the open project and its bytes' hashes. A batch that changed
    nothing has `touched` empty and no `write`: nothing was written. */
export type ProjectBatchAnswer =
  | { inverse: OperationCall[]; touched: Touched[]; write?: number; exact?: ProjectWriteExact }
  /** `code`: the system's error code when the disk refused (ENOSPC, EACCES, …): the page keeps
      the change, unsaved (`keepsChange`), and Output names the code. */
  | {
      problem: ProjectWriteProblem;
      reason?: string;
      code?: string;
      /** In a batch of several: which call was refused (from 0). */
      at?: { index: number; reason: string };
      /** The refused call's own refusal (code, message, field, accepted), for agents. */
      refusal?: Refusal;
    };

/**
 * Another program's save of project.json, as main told it apart from its own writes (plan Task
 * 19, spec §4.3): the page records one `outside` entry. `write`: its number among main's writes
 * (`ProjectPayload.writes`), which orders it; `inverse`: the call that undoes it (the document
 * before, put back whole); `touched`: the values it changed; `exact`: the bytes' hashes, so its
 * undo writes the bytes from before while the file is still as the save left it.
 */
export interface ProjectOutsideChange {
  write: number;
  inverse: OperationCall[];
  touched: Touched[];
  exact: ProjectWriteExact;
  /** The agent whose write it was (`kinetic apply`, which notes its writes, agent-write.ts);
      absent for another program's save. */
  by?: `agent:${string}`;
  /** The agent's own words for the change (a batch's `label`). */
  label?: string;
  /** The agent's request the write belongs to (`kinetic apply --request`), from its note. */
  request?: string;
}

export interface SnapshotInfo {
  name: string;
  time: number;
  edits: number | null;
}

/** A refusal the user reads in the window: its words may be the window's own (`t`), with the user's
    data in them. It never goes to an agent, which gets `Refusal`, in Kinetic's sentences. */
export type ShownRefusal = Omit<Refusal, "message"> & { message: string };

/** What a saved copy holds that Kinetic can't use (a name ending in .asar), and the copy's folder in
    the project: its files can still be taken from there. */
export interface SnapshotAsar {
  item: string;
  folder: string;
}
export type SnapshotPreview =
  | { token: string; load: LoadPayload | null }
  | { refusal: ShownRefusal & { asar?: SnapshotAsar } };
export type SnapshotAnswer =
  | { refusal: ShownRefusal }
  | {
      ok: true;
      undo?: string;
      expired?: string[];
      touched: Touched[];
      write?: number;
      changes?: CodeChange[];
      doc?: ProjectDoc;
      load?: LoadPayload;
    };

export type WaveformKey = { hash: string } | { reason: "size" | "read" } | null;

export interface ProjectPayload {
  /** Audio asset ids to opaque file identities. No paths or sound bytes in this payload. */
  waveSources?: Record<string, string>;
  /** Added at the IPC boundary. Stable across reloads, distinct for every successful open. */
  sessionId?: number;
  dir: string;
  name: string;
  /** null when the project can't be rendered (see `problems`) or the read was superseded. */
  load: LoadPayload | null;
  /** Main finished a newer write while this read was bundling. Only file observers need it. */
  superseded?: true;
  problems: Problem[];
  changed: string[];
  reason: "open" | "reload" | "gone";
  /** The project prefs (`prefs` in project.json, unknown ids kept), when project.json could be
      read; {} when it has none or they aren't an object. Absent when it couldn't be read: the page
      keeps the prefs it has, as it keeps the last good project. */
  prefs?: Record<string, unknown>;
  /** How many of the app's own writes to project.json (`project.applyBatch`) and of the other
      programs' saves it told the page of (`ProjectOutsideChange`) came before this payload's
      project.json was read, counted per open. A payload read before the newest
      write the page has had answered is older than what the page shows: its `prefs` are not
      used. Main asks for a reload after every write and tries a failed one once more; if that
      fails too, the next change to the files reloads. Absent on a payload that read nothing. */
  writes?: number;
  /** This read includes the previous page's writes. Their answers cannot reach this page. */
  previousPageWrite?: true;
  /** The project-local prefs (`.kinetic/prefs.json`, unknown ids kept), on an open payload only:
      main reads them before it sends the open, so the page's first frame of the project has them
      ({} when there are none or the file can't be used). */
  localPrefs?: Record<string, unknown>;
}

/**
 * Why "Show Safe Zones Folder" couldn't show the folder: `reason` and `fix` in plain English for
 * Output (English by design), and `step`, what to do, which the page says in its own language
 * (owner decision 3: main sends keys, never text, for what the window shows).
 */
export interface FolderFailure {
  reason: string;
  fix: string;
  step:
    | { key: "allowWriting" | "makeIt" | "openIt"; folder: string }
    | { key: "removeLink" | "moveFile" | "restart" };
}

/**
 * The answer to opening a project: on failure, a message fit to show the user as it is.
 * `project` is true when the cause is the user's own project (a missing folder, bad files): it
 * goes to Output. Without it the failure is an application issue.
 */
export type OpenResult = { ok: true } | OpenFailure;
/**
 * A failed open: `message` in English for Output; `project` marks the user's own problem (see
 * shared/project-error.ts); `dir` the folder; `cause`, for the user's own problem, why, which the
 * start screen says in the window's language (main sends no words for it, owner decision 3);
 * `item`, with the cause "asar", the file or folder to rename.
 */
export type OpenFailure = {
  ok: false;
  message: string;
  project?: true;
  dir?: string;
  cause?: OpenCause;
  item?: string;
};

/** How the last window session ended (given once per launch; see `diagnostics.lastSession`). */
export interface LastSession {
  crashed: boolean;
  /** The newest report from the app or the UI written since that session started. */
  reportId?: string;
  /** The project that was open, so the dialog can offer to reopen it. */
  lastProject?: string;
}

/**
 * One file of the user's safe-zone library, as main read it: its name (never a path) and its
 * parsed JSON, not yet checked against the format; or why it couldn't be read, in plain words.
 */
export type SafeZoneFile = { file: string; json: unknown } | { file: string; error: string };

/** Main returns the version it actually measured, or null if canceled. The lists are bounded
    before crossing the bridge. Totals cover the whole mix, including any omitted broken clips. */
export type SoundAnswer =
  | { check: SoundCheck; key: string; brokenCount?: number }
  | { problem: "busy" | "unsaved" | "failed"; details?: string[] }
  | null;

export interface KineticBridge {
  app: {
    version: string;
    testHooks: boolean;
    /**
     * This run's machine facts (ADR 0012: OS, install kind, sandbox), read once by main. UI code
     * reads them through `machineFacts()` (ui/machine-facts.ts), never here.
     */
    facts: MachineFacts;
    /**
     * Ends this run through the session's one ending (`endRun`, strict: agents stopped, the
     * page's own saves, settings, the window, the layout state, the project's local prefs, the
     * log, the clean-exit mark), then starts Kinetic again, which reopens the open project
     * (main/restart.ts). Rejects, still running, if anything couldn't be saved. Answers
     * "cancelled", still running, when a launch turned the restart back (#147): nothing failed,
     * and the launch's folder opens.
     */
    restart(): Promise<"cancelled" | undefined>;
    /**
     * Main's ending (a quit, a closed window, a restart) asks the page to save what it holds:
     * `save` runs (ui/shell/app-ending.ts `saveForEnding`) and its answer goes back
     * (main/page-ending.ts). Returns the removal.
     */
    onEnding(save: () => Promise<boolean>): () => void;
    /** Main's ending turned back and the app runs on (a launch during it, #147; a restart that
        failed after the page saved): `fn` runs (`endingTurnedBack`). Returns the removal. */
    onRunsOn(fn: () => void): () => void;
  };
  help: {
    /** Opens the packaging guide's Ubuntu-based section (a fixed URL) in the browser. */
    openSandboxGuide(): Promise<void>;
  };
  /** Newer releases of Kinetic (#27). Main checks, and downloads what it verified when the user
      chooses to; no call takes an address, a name or a path. Nothing is installed. */
  updates: {
    /** The verified newer release main found last and its download, or null. */
    notice(): Promise<UpdateNotice | null>;
    /** Hears each change of `notice`. Returns the removal. */
    onNotice(cb: (notice: UpdateNotice | null) => void): () => void;
    /** Checks now, whatever Automatic Update Checks says. */
    check(): Promise<CheckResult>;
    /** Checks now and, when that verifies a newer release, opens its page in the browser. */
    open(): Promise<CheckResult>;
    /** Checks again, then downloads the offered release's package to the Downloads folder;
        `onNotice` tells how it goes. Answers the check when nothing is downloaded because of it. */
    download(): Promise<CheckResult | undefined>;
    cancelDownload(): Promise<void>;
    /** Shows the downloaded file, selected, in the file manager. */
    showDownload(): Promise<void>;
  };
  /**
   * Settings of user and machine scope (settings.json, machine.json), keyed by setting id
   * (docs/guide/settings.md). Values come as stored: read each through `resolveValue`.
   */
  settings: {
    /** Every stored value of both files, unknown and bad ones included. */
    all(): Promise<{ user: Record<string, unknown>; machine: Record<string, unknown> }>;
    /** The same, as they were when this run of the app started (a page reload keeps them): what a
        setting that applies after a restart is still using. */
    atStart(): Promise<{ user: Record<string, unknown>; machine: Record<string, unknown> }>;
    /** Stores `value` as given. Rejects, storing nothing, for a core id in the wrong scope, a value
        its schema refuses (the message is the check's strings key, if it has one), an unknown
        `kinetic.` id, a malformed id, or a value that isn't plain JSON of at most 64 KiB. */
    set(scope: "user" | "machine", id: string, value: unknown): Promise<void>;
    /** Removes the stored value, so the default applies. */
    reset(scope: "user" | "machine", id: string): Promise<void>;
    /** Calls `cb` after each accepted `set` or `reset`, and once (no `id`) after an import or its
        undo; returns the unsubscribe function. */
    onChanged(cb: (scope: "user" | "machine", id?: string) => void): () => void;
    /** The next notice for the user, each given once (null when none is left): a settings file
        that was reset or couldn't be read, or the window having been restarted after a crash.
        Call until null; each is its own toast (`noticeText`). */
    notice(): Promise<Notice | null>;
    /** Calls `cb` with each notice main has for the user while the page runs (e.g. settings
        couldn't be saved); returns the unsubscribe function. */
    onNotice(cb: (notice: Notice) => void): () => void;
    /** Asks where to save (the dialog asks before replacing a file), then writes the user's
        non-default user-scope settings there (docs/guide/settings.md). Machine settings, state
        and project prefs are never written. */
    exportTo(): Promise<{ path: string } | { cancelled: true } | { problem: SettingsFileProblem }>;
    /** Asks for a file (at most 1 MiB) and says what importing it would change, writing nothing:
        the ids that really change and which of those would replace a value the user set. */
    importPlan(): Promise<ImportPlan | { cancelled: true } | { problem: SettingsFileProblem }>;
    /** Imports the file of a plan (once): only ids that really change are written, all in one
        write. Skipped ids come with their reason. */
    importApply(
      token: string,
    ): Promise<ImportResult | { problem: SettingsFileProblem } | { stale: ImportPlan }>;
    /** The user said no to a plan: main forgets the file it kept. */
    importDrop(token: string): Promise<void>;
    /** Undoes one import: `previous` must be that import's answer (once). Settings changed
        since the import keep their value and are listed in `left`. Rejects for any other list, or
        if the write fails. */
    restore(previous: PreviousValue[]): Promise<{ left: string[] }>;
  };
  /** The interface languages (docs/guide/strings.md): this build's language files. */
  strings: {
    /** The language codes this build has a file for, sorted; English always. */
    locales(): Promise<string[]>;
    /** One language's texts by key; null for English, an unknown code or a file that can't be
        used (missing, over 1 MiB, invalid JSON, a value that isn't text). */
    load(code: string): Promise<Record<string, string> | null>;
  };
  /** What the app remembers on its own (state.json): window, recent projects, layout, hints. */
  state: {
    get(): Promise<AppState>;
    /** Merges `patch` (known fields only) and saves it. Rejects, changing nothing, on a bad value. */
    update(patch: Partial<AppState>): Promise<void>;
  };
  diagnostics: {
    /** Whether the last window session ended badly; answers once per launch, then crashed:false. */
    lastSession(): Promise<LastSession>;
    /** The user dismissed the "closed unexpectedly" dialog: a recorded crash stops showing. */
    dismissLastSession(): Promise<void>;
    /** Crash reports, newest first. */
    listReports(): Promise<CrashSummary[]>;
    /** One report, with the home folder hidden as `~`. Rejects for an unknown id. */
    readReport(id: string): Promise<CrashReport>;
    /** Copies a report to the clipboard as plain text (home folder hidden). `includeOutput`
        (default true) adds the Output log of the run. */
    copyReport(
      id: string,
      opts?: { includeOutput?: boolean; includeSystem?: boolean },
    ): Promise<void>;
    /** Opens the diagnostics folder (never a file in it) in the file manager. */
    openFolder(): Promise<void>;
    /** Sends a log line or an error to main, which writes it. Fire and forget. */
    send(msg: DiagMessage): void;
    /** Passes on an event from the preview worker; main records it as proc "worker" whatever it
        claims (component code runs there). Fire and forget. */
    sendWorker(msg: DiagMessage): void;
  };
  output: {
    /** Sends one Output entry to main, which saves it to this run's file. Rejects a malformed
        entry; long text is cut (text 4 KB, detail 16 KB). */
    append(entry: OutputEntry): Promise<void>;
    /** Lines main adds to Output (a snapshot that wasn't taken); the page checks each
        (`parseOutputLine`) and appends it. Returns the unsubscribe. */
    onLine(cb: (line: unknown) => void): () => void;
  };
  window: {
    /** Sets the interface size (zoom factor, 0.8 to 2). Rejects other values. */
    setZoom(factor: number): Promise<void>;
    setFullScreen(on: boolean): Promise<void>;
    isFullScreen(): Promise<boolean>;
    /** Sets the window title (the title bar and task switcher). */
    setTitle(title: string): Promise<void>;
    /** Hold the OS close for a question, unsaved changes or both. The question
        flag distinguishes a dismissed question from a completed save. */
    setCloseHeld(held: boolean, unsaved?: number, question?: boolean): Promise<void>;
    /** Calls `cb` with the blocked window's key and whether a question held
        the main window's close. Returns the unsubscribe function. */
    onCloseBlocked(cb: (key: string, forQuestion: boolean) => void): () => void;
    /** Closes the main window as its X does, which quits the app. The page's own `window.close()`
        skips main's close event, and the app would live on while a hidden window is open. */
    close(): Promise<void>;
  };
  /** The Mac's menu bar (ui/shell/system-menu.ts); nothing calls it on another system. */
  menu: {
    /** Shows these menus in the menu bar. Rejects a shape main can't use. */
    show(menu: SystemMenu): Promise<void>;
    /** Calls `cb` with the command chosen in the menu bar. Returns the unsubscribe function. */
    onRun(cb: (commandId: string) => void): () => void;
  };
  /**
   * The extra windows (ADR 0016). The page `prepare`s a window, then opens
   * `kinetic-ui://app/window.html#<key>` with `window.open(url, key)` and renders into it; main
   * allows that open once per `prepare` and owns the window's place, keep on top and close.
   */
  windows: {
    /** Announces a window before it is opened. Rejects a spec main can't use. */
    prepare(spec: WindowSpec): Promise<void>;
    /** Closes the window (the page's answer to `onCloseRequested`, or its own close). */
    close(key: string): Promise<void>;
    /** Says the page heard a close request for `key` and decides it (a question, a dock back).
        A request left unheard for 2 s lets the next X close the window. */
    closeHeard(key: string): Promise<void>;
    /** Brings the window forward (restored if minimised) and gives it the focus. */
    focus(key: string): Promise<void>;
    /** Keeps the window above others, or not (runtime state, never saved). */
    setKeepOnTop(key: string, on: boolean): Promise<void>;
    /** The connected displays. */
    displays(): Promise<WindowDisplay[]>;
    /** The user asked to close an extra window (its X, Alt+F4): main kept it open; the page
        decides what the close means and calls `close`. Returns the unsubscribe function. */
    onCloseRequested(cb: (key: string) => void): () => void;
    /** Main closed a window the page did not close (the close backstop, an unanswered X): no
        unload reaches the page, and its `closed` flag is set later. Returns the unsubscribe
        function. */
    onClosed(cb: (key: string) => void): () => void;
    /** A `remember: "page"` window moved or was resized: where it is now. */
    onPlaceChanged(cb: (key: string, place: SavedPlace) => void): () => void;
  };
  library: {
    /** The user's safe-zone set files (`<userData>/library/safe-zones/*.json`), read-only, in
        name order. A missing folder gives an empty list. Rejects, with a message fit to show,
        when the folder can't be listed. */
    safeZones(): Promise<SafeZoneFile[]>;
    /** Open a listed name for editing. Its revision belongs to this file only. */
    openSafeZoneSet(
      file: string,
    ): Promise<SafeZoneResult<{ set: ZoneSet; source: SafeZoneSource }>>;
    /** A null source creates a new set. Only an unchanged source can be replaced. */
    saveSafeZoneSet(
      set: ZoneSet,
      source: SafeZoneSource | null,
    ): Promise<SafeZoneResult<{ file: string }>>;
    /** Main picks both paths. Import opens a draft, Export makes a new file. Null means cancelled. */
    importSafeZoneSet(): Promise<SafeZoneResult<{ set: ZoneSet }> | null>;
    exportSafeZoneSet(set: ZoneSet): Promise<SafeZoneResult | null>;
    /** Opens the safe-zone library folder in the file manager, making it (empty) if it is
        missing. Takes no path. Resolves to null when it opened, else to why not and what to do
        (both fit to show). */
    showSafeZonesFolder(): Promise<FolderFailure | null>;
  };
  clipboard: {
    /** Puts plain text on the clipboard (the page itself has no clipboard permission). Rejects
        for a non-string or text over 1 MB. */
    writeText(text: string): Promise<void>;
  };
  /** Importing files into the open project (main/app-import.ts). */
  imports: {
    /** The system's file dialog: how many files were chosen, 0 when it is canceled. With `relink`
        it takes one, and `run` gives that asset the file: the answer has each asset that changed. */
    choose(title: string, relink?: Relink): Promise<number>;
    /** Copies the files last chosen, or those of the drop whose event is being handled, into the
        project open as `sessionId` and has the page add them (`onWrite`). Each choice and each drop
        is good for one call. `run`: the caller's own number, which `onWrite` gets. */
    run(run: number, sessionId: number, from: ImportSource): Promise<ImportAnswer>;
    /** Cancels a job until its files are copied. */
    cancel(job: number): Promise<void>;
    /** Main copied the files: add them, then answer with `written`. */
    onWrite(cb: (write: ImportWrite) => void): () => void;
    written(id: number, made: boolean): void;
    /** The imports under way, each time that changes. */
    onJobs(cb: (jobs: ShownJob[]) => void): () => void;
  };
  /** One measurement of the whole saved mix, with progress in seconds. */
  sound: {
    measure(sessionId: number, run: number): Promise<SoundAnswer>;
    cancel(sessionId: number, run: number): Promise<void>;
    onProgress(cb: (run: number, done: number, total: number) => void): () => void;
  };
  /** Exporting the open project as a video (main/app-export.ts). One runs at a time. */
  exports: {
    /** Where the next export of the project open as `sessionId` goes: the folder and name it had
        last, first its own folder. Null when that project isn't open. `start` uses this folder. */
    place(sessionId: number): Promise<ExportPlace | null>;
    /** The system's folder dialog; the folder chosen, which `start` then uses, or null. */
    chooseFolder(sessionId: number, title: string): Promise<string | null>;
    /** Whether the folder last shown has room for such a video (`total`: its frames; `sound`: it
        gets a sound track). */
    room(
      sessionId: number,
      video: { width: number; height: number; fps: number; total: number; sound: boolean },
    ): Promise<ExportRoom | null>;
    /** Starts an export of the project as it is on disk, once its pending saves have landed. The
        page asks through `startExport` (ui/export-job.ts), which waits for its own changes. */
    start(ask: ExportAsk): Promise<ExportStart>;
    /** Stops the export of that number; `onState` tells when it has cleaned up. */
    cancel(id: number): Promise<void>;
    /** Shows the video of the last export in its folder, or plays it in the system's player: main
        opens only the file it has just made, while it is still that one. */
    show(id: number): Promise<ExportOpened>;
    play(id: number): Promise<ExportOpened>;
    /** The export that runs, or the last one, for a page that was reloaded. */
    state(): Promise<ExportState | null>;
    /** Each change of it; progress a few times a second. */
    onState(cb: (state: ExportState) => void): () => void;
  };
  /** Saving a frame of the open project as a PNG, or copying it (main/app-frame.ts). One at a
      time. */
  frames: {
    /** Draws the frame of the project as it is on disk while the system's save dialog asks for its
        place. The page asks through `saveFrame` (ui/exporting/save-frame.ts), which waits for its
        own changes. `title`: the dialog's. */
    save(ask: FrameAsk & { title: string }): Promise<FrameAnswer>;
    /** The user's answer to `exists`. It holds for that very file: one that changed since is asked
        about again. */
    replace(yes: boolean): Promise<FrameAnswer>;
    /** Shows the picture saved last in its folder, while it is still that one. */
    show(id: number): Promise<"ok" | "gone">;
    /** Puts the same picture on the clipboard. `ok` once the system has taken it. */
    copy(ask: FrameAsk): Promise<FrameCopied>;
  };
  project: {
    /** Shows the folder picker; the chosen folder, or null when cancelled. */
    openDialog(title: string): Promise<string | null>;
    /** Locate replaces the old shortcut only once the chosen project has opened. */
    open(dir: string, replaceRecent?: string): Promise<OpenResult>;
    /** Missing folders in the saved list. A permission failure does not mean missing. */
    missingRecents(): Promise<string[]>;
    /** Forget the shortcut, leaving project files alone. */
    removeRecent(dir: string): Promise<void>;
    /**
     * Where New Project starts: `parent` as given, else the folder the last new project was made
     * in, else Documents/Kinetic; and the names already in it (`taken`, files and folders), so
     * the dialog can pick a free one.
     */
    newDefaults(parent?: string): Promise<{ parent: string; taken: string[] }>;
    /**
     * Makes a project from a template and opens it. On success the folder is remembered as the
     * next default and the project is open (Recent and the payload follow) when this resolves; an
     * open that fails comes back as `reason: "openFailed"` with the open's own `failure`. `message` is
     * for Output only.
     */
    create(req: NewProjectRequest): Promise<CreateResult>;
    /** The system folder picker (with a New Folder button) starting at `start`; null when cancelled. */
    chooseParent(start: string, title: string): Promise<string | null>;
    /** The session actually closed, or null when a newer request won. */
    close(): Promise<number | null>;
    /**
     * Test hooks only (absent otherwise): registers these templates in main's registry too, so
     * Create finds templates a test added to the page's registry. Ids are `<owner>.<name>`.
     */
    testRegisterTemplates?(defs: TemplateDef[]): Promise<void>;
    /** Calls `cb` for each project payload; returns the unsubscribe function. */
    onPayload(cb: (p: ProjectPayload) => void): () => void;
    /** Calls `cb` with each save of project.json by another program (`ProjectOutsideChange`). */
    onOutside(cb: (c: ProjectOutsideChange) => void): () => void;
    /** Calls `cb` with the failure when a project opened by the app itself (launch folder,
        second launch, last project) could not open. */
    onError(cb: (failure: OpenFailure) => void): () => void;
    /** Calls `cb` with a folder the app was asked to open while the page runs (a second launch
        with a folder): the page opens it as its own Open does, asking first about unsaved
        changes. */
    onOpenRequested(cb: (dir: string) => void): () => void;
    /** Shows the open project's folder in the file manager. */
    revealFolder(): Promise<void>;
    /** Copies what connects an AI app to the open project (`kinetic mcp --config`'s block).
        Resolves to nothing: it holds this computer's paths. Rejects when it wasn't copied. */
    copyAiSetup(): Promise<void>;
    /**
     * Opens a file of the open project (a path relative to its folder) in the editor command from
     * settings, or in the first known editor found (Kate, then VS Code). `line` starts at 1. Rejects, with a message
     * fit to show, for a file outside the project or an editor that won't start.
     */
    openInEditor(file: string, line?: number): Promise<void>;
    /** The file and line to open for a clip that failed to draw, or null if it can't be found. */
    locateClip(clip: {
      clipId: string;
      component: string;
      kind: string;
    }): Promise<{ file: string; line: number } | null>;
    /** The path of a file or folder the user dropped on the window ("" if it has none). */
    pathForFile(file: File): string;
    /**
     * Runs a batch of operations on the open project's project.json, all or nothing, written once
     * (an undoable change, hard rule 3), and gives the calls that undo it. Refused with a problem
     * to show (`projectWriteText`) when no project is open, project.json has errors or can't be
     * written, or an operation refuses; `reason` is the plain English cause for Output and the
     * diagnostics log, never the toast. Rejects (nothing written) for a malformed batch, an
     * unknown operation, or an internal one (an undo step) that main didn't hand out as an undo
     * of this open project (#205). Docs: docs/guide/settings.md.
     */
    applyBatch(calls: OperationCall[], meta: ProjectBatchMeta): Promise<ProjectBatchAnswer>;
    /** The fonts that come with Kinetic, each `id` its name, in the order to offer them. */
    starterFonts(): Promise<LoadAsset[]>;
    /** Copies the starter font named `font` (none: the one Add Text brings) and its licence into the
        project open as `sessionId`, never over a file. It is no asset yet: `addAsset` makes it one,
        and Undo leaves the file. */
    copyStarterFont(sessionId: number, font?: string): Promise<StarterFontAnswer>;
    /**
     * Tells main the props the components of the project at `dir` declare, as the Preview's worker
     * loaded them. Only a complete build can authorize prop edits. A partial build still identifies files.
     * Ignored unless `dir` is the open project.
     */
    publishComponents(
      dir: string,
      components: Record<string, ComponentInfo> | null,
      complete: boolean,
    ): void;
    /** Confirm a live document before drawing its first frame. */
    beginPreview(previewId: number, revision: string | undefined): Promise<boolean>;
    slowDraw(previewId: number, draw: DrawNotice | null): void;
    /** A clip id retries its component, null resumes Preview. The palette omits the clip
        for recorded crashes or names a Preview timeout if there was no crash. */
    retryRender(
      previewId: number,
      revision: string | undefined,
      clip?: string | null | { timedOut: string },
    ): Promise<boolean>;
    onRenderState(cb: (previewId: number, state: RenderState | undefined) => void): () => void;
    /** The open project's project-local prefs (`.kinetic/prefs.json`), as stored; {} when none. */
    localPrefs(): Promise<Record<string, unknown>>;
    /** How many snapshots the open project has (0 with none open). */
    snapshotCount(): Promise<number>;
    listSnapshots(): Promise<SnapshotInfo[]>;
    /** The open project's pending agent drafts (#401); none with no project open. */
    drafts(): Promise<DraftSummary[]>;
    /** The file names of all drafts that wait, unread: enough to count them. */
    waitingDrafts(): Promise<string[]>;
    /** Calls `cb` when `waitingDrafts` may answer something else: a draft came, changed or went,
        or another project (or none) is open. */
    onDrafts(cb: () => void): () => void;
    /** A draft replayed on the project as it is now, with the creator's choices. */
    reviewDraft(
      agent: string,
      id: string,
      revision: string,
      choices: DraftChoice[],
    ): Promise<DraftReview | { refusal: DraftRefusal }>;
    /** Reads what the review of the same draft and choices draws. Writes nothing. Its render is
        bracketed by `beginSnapshot` and `endSnapshot`; a new ask for a `version` ends its older one. */
    previewDraft(
      agent: string,
      id: string,
      revision: string,
      choices: DraftChoice[],
      version: DraftVersion,
    ): Promise<DraftPreview | { superseded: true } | { refusal: DraftRefusal }>;
    /** The review's picture closed: main ends what it draws and stops watching the draft's files. */
    endDraftPreview(): void;
    /** Discards the draft the creator saw at `revision`; the request ends for its agent. */
    discardDraft(
      agent: string,
      id: string,
      revision: string,
    ): Promise<{ ok: true } | { refusal: ShownRefusal }>;
    /** Discards a draft Kinetic can't read, by its `file` from `drafts()`. */
    discardUnreadableDraft(file: string): Promise<{ ok: true } | { refusal: ShownRefusal }>;
    previewSnapshot(name: string): Promise<SnapshotPreview>;
    /** Bracket the worker, independently of the token for Restore: a snapshot draws one frame, a
        draft's version any (begin it once for its load). */
    beginSnapshot(previewId: number, frame: number): Promise<boolean>;
    endSnapshot(previewId: number): void;
    restoreSnapshot(request: { token: string }): Promise<SnapshotAnswer>;

    /** The content hash, before the page asks for audio bytes. */
    waveformKey(source: string, sessionId: number): Promise<WaveformKey>;
    /** An audio asset's file bytes (for its waveform; the render worker never gets them), or
        null when the session changed, the asset is missing or its file cannot be read. */
    audioBytes(source: string, sessionId: number): Promise<Uint8Array | null>;
    /** At most `MAX_SOUND_PIECE` bytes of an audio asset's file from `position`, to play it
        (`SoundFiles` in sound-reader.ts asks for them). `source` as for `audioBytes`. */
    soundPiece(
      source: string,
      position: number,
      length: number,
      sessionId: number,
    ): Promise<SoundPiece>;
    /** A file of the open project's cache folder (`.kinetic/cache/<name>`, view data such as a
        sound's waveform peaks): its bytes, or null when there is none (or the session changed). */
    cacheRead(name: string, sessionId: number): Promise<Uint8Array | null>;
    /** Writes a cache file (`project-cache.ts`: one plain name, never through a link); nothing
        when the session changed. */
    cacheWrite(name: string, bytes: Uint8Array, sessionId: number): Promise<void>;
    /** Stores one project-local pref (undefined removes it) and gives every value now stored.
        Rejects, storing nothing, when no project is open, the id or value is refused (as for
        `settings.set`), or the file can't be written (the message is a strings key). `over`: the
        value it is to replace; when another is stored by then, that one stays. */
    setLocalPref(id: string, value: unknown, over?: unknown): Promise<Record<string, unknown>>;
  };
  /**
   * The open project's code files: the files under `components/` only (shared/code-files.ts,
   * plan Task 48). A refusal is a `Refusal` with a `code.*` code (`code.noProject` with none
   * open); rejects only when the caller isn't the app's own window.
   */
  code: {
    /** The files under `components/`, as `components/...` names, sorted; [] with no project. */
    list(): Promise<string[]>;
    /** A code file's text and the hash of its bytes (the next change's `expect`). */
    read(file: string): Promise<CodeFile | { refusal: Refusal }>;
    /** One change (write, create, rename, delete), all or nothing, one at a time; its answer
        holds the change that undoes it. */
    apply(change: CodeChange): Promise<CodeAnswer>;
  };
}

declare global {
  interface Window {
    kinetic: KineticBridge;
  }
}
