/**
 * Importing files in the app, for every way in (Import Files…, a drop, the Add menu): main copies
 * them (main/app-import.ts), then asks the page to add them (`addImported`), so an import is one
 * entry of the history, with the clips it makes where a place on the Timeline was pointed at.
 * It waits for a drag to end first: another change would end the drag. Afterwards a toast says
 * what the Timeline doesn't show, and Output names each refused file and why.
 */
import { createOperationContext } from "@kinetic/project";
import { roomToFree } from "../shared/disk-room.js";
import type { ImportAnswer, ImportSource, ImportWrite, ShownJob } from "../shared/imports.js";
import { oneLine } from "../shared/one-line.js";
import { type ProjectSelection, replaceSelection, sameSelection } from "../shared/selection.js";
import { t, type UiText, userText } from "../shared/strings/index.js";
import { reportFailure } from "./command-errors.js";
import { type Command, isTextEntry } from "./commands/registry.js";
import { applyBatch, gestureInProgress, subscribeGesture } from "./history.js";
import { notifyAll } from "./listeners.js";
import { modalOpen } from "./look/kit/close-guard.js";
import { isParkedFocus, keepFocusAcross } from "./look/kit/focus-modality.js";
import { mainDocument } from "./look/kit/host-window.js";
import { appendOutput } from "./output/log.js";
import { newClipLength, newTrack } from "./panels/timeline/add-clip.js";
import { sayClipAdded, sayClipsAdded } from "./panels/timeline/clip-added.js";
import { clipsOf } from "./panels/timeline/model/import-clips.js";
import type { PointerPlace } from "./panels/timeline/model/landing.js";
import { currentTimelineModel } from "./panels/timeline/use-model.js";
import { timelineViewport } from "./panels/timeline/viewport-handle.js";
import { isSwitchingProject, subscribeProjectSwitch } from "./project.js";
import { getProjectSelection, setProjectSelection } from "./selection.js";
import { useStore } from "./store.js";
import { videoSizeOf } from "./video-size.js";

/** An import the page asked for. `place`: where its clips go; none are made without one. */
interface Run {
  place?: PointerPlace | undefined;
  /** What had the focus, and what was selected, as it began. */
  focus: Element | null;
  selection: ProjectSelection;
  /** The change was made. */
  added: boolean;
  /** How many clips it made. */
  clips: number;
}
let lastRun = 0;
const runs = new Map<number, Run>();

/** Import Files…: the system's file dialog, then the import. */
export async function chooseAndImport(place?: PointerPlace): Promise<void> {
  const asked = useStore.getState().project?.sessionId;
  const count = await window.kinetic.imports.choose(t("import.choose"));
  // canceled, or another project opened behind the dialog
  if (count === 0 || useStore.getState().project?.sessionId !== asked) return;
  await importFiles(count, "dialog", place);
}

/** Imports the `count` files just chosen or dropped into the open project. Of a drop, call it
    while the event is handled: main forgets the files after it. */
export async function importFiles(
  count: number,
  from: ImportSource,
  place?: PointerPlace,
): Promise<void> {
  const project = useStore.getState().project;
  if (project?.sessionId === undefined) return;
  if (project.load.readOnly) {
    failed(count, undefined, t("import.readOnly.fix"));
    return;
  }
  const id = ++lastRun;
  const run: Run = {
    place,
    focus: mainDocument().activeElement,
    selection: getProjectSelection(),
    added: false,
    clips: 0,
  };
  runs.set(id, run);
  try {
    const r = await window.kinetic.imports.run(id, project.sessionId, from);
    // all of them were in the project already: only their clips are new
    if (r.ok && !run.added && place) await addImported(run, project.sessionId, [], r.files);
    report(r, run, count);
  } catch (e) {
    reportFailure({ id: "file.import", title: t("command.file.import") }, e);
  } finally {
    runs.delete(id);
  }
}

/** Once no drag is under way and no project is being opened or closed. */
function whenQuiet(): Promise<void> {
  return new Promise((resolve) => {
    const offs: (() => void)[] = [];
    const look = () => {
      if (gestureInProgress() || isSwitchingProject()) return;
      for (const off of offs.splice(0)) off();
      resolve();
    };
    offs.push(subscribeGesture(look), subscribeProjectSwitch(look));
    look();
  });
}

/** Whether the user is in the middle of something the new clips' selection would take away: a
    dialog, typing, or a control they went to or something they selected since the import began (a
    click on a clip moves no focus). */
function busyElsewhere({ focus, selection }: Run): boolean {
  const { activeElement: now, body } = mainDocument();
  const nowhere = now === null || now === body || isParkedFocus(now);
  return (
    modalOpen() ||
    isTextEntry(now) ||
    !(nowhere || now === focus) ||
    !sameSelection(getProjectSelection(), selection)
  );
}

/** Adds what was copied (`calls`) and the clips, as one change. False when it wasn't made. */
async function addImported(
  run: Run | undefined,
  sessionId: number,
  calls: ImportWrite["calls"],
  files: ImportWrite["files"],
): Promise<boolean> {
  await whenQuiet();
  const project = useStore.getState().project;
  if (!project || project.sessionId !== sessionId) return false;
  const model = currentTimelineModel();
  const made = run?.place
    ? clipsOf(files, {
        model,
        place: run.place,
        fps: project.fps,
        video: videoSizeOf(project.load.project),
        length: newClipLength(project.fps),
        newId: createOperationContext().newId,
        newTrack: (id, kind, n) => newTrack(model, id, kind, n),
      })
    : { calls: [], clips: [] };
  const all = [...calls, ...made.calls];
  if (all.length === 0) return true;
  // a refusal has its own toast
  if (!(await applyBatch(all, { by: "you", label: "command.file.import" }))) return false;
  if (run) {
    Object.assign(run, { added: true, clips: made.clips.length });
    showClips(made.clips, run);
  }
  return true;
}

function showClips(ids: string[], run: Run): void {
  const after = currentTimelineModel();
  const boxes = ids.flatMap((id) => after.clips.get(id) ?? []);
  const [first] = boxes;
  if (!first) return;
  const track = after.tracks[first.track];
  if (!busyElsewhere(run)) {
    setProjectSelection(replaceSelection({ clips: ids }));
    if (track) timelineViewport()?.reveal?.(track.id, first.id);
  }
  if (boxes.length === 1) sayClipAdded(first.name, track?.name ?? "");
  else sayClipsAdded(boxes.length);
}

// ---- what is said ----

/** What to do about a file or an import that was refused, by its code (main/import-files.ts,
    main/media-header.ts). */
function fixFor(code: string): UiText<"errorFix"> {
  switch (code) {
    case "import.folder":
      return t("import.folder.fix");
    case "import.notFound":
      return t("import.notFound.fix");
    case "import.unreadable":
      return t("import.unreadable.fix");
    case "import.changed":
      return t("import.changed.fix");
    case "import.tooLarge":
      return t("import.tooLarge.fix");
    case "import.empty":
    case "import.damaged":
      return t("import.damaged.fix");
    case "import.heic":
      return t("import.heic.fix");
    case "import.svg":
      return t("import.svg.fix");
    case "import.raw":
      return t("import.raw.fix");
    case "import.video":
      return t("import.video.fix");
    case "import.fontCollection":
      return t("import.fontCollection.fix");
    case "import.unreadableSound":
      return t("import.unreadableSound.fix");
    case "import.unsupported":
    case "import.notFile":
      return t("import.unsupported.fix");
    case "import.diskFull":
      return t("import.diskFull.fix");
    case "import.closed":
      return t("import.closed.fix");
    default:
      return t("import.other.fix");
  }
}

function amount(bytes: number): UiText<"errorFix"> {
  const room = roomToFree(bytes);
  return "gb" in room ? t("import.diskFull.fixGB", room) : t("import.diskFull.fixMB", room);
}

function failed(count: number, name: string | undefined, fix: UiText<"errorFix">): void {
  const what =
    count === 1 && name !== undefined
      ? t("import.failed.whatOne", { file: userText(oneLine(name, 32)) })
      : t("import.failed.what", { count });
  useStore.getState().toast(t("app.error.toast", { what, fix }), "bad");
}

function report(r: ImportAnswer, run: Run, asked: number): void {
  const { toast } = useStore.getState();
  // each file's own reason, by name: never a folder, since agents can read Output
  for (const f of r.refused) appendOutput({ level: "warn", source: "Import", text: f.message });

  if (!r.ok) {
    const { code, message } = r.problem;
    // the change's own refusal has a toast already
    if (code === "import.notSaved") return;
    if (code === "import.canceled") {
      toast(t("import.canceled"));
      return;
    }
    if (!r.refused.some((f) => f.message === message))
      appendOutput({ level: "error", source: "Import", text: message });
    if (code !== "import.none") {
      failed(asked, r.refused[0]?.name, r.short === undefined ? fixFor(code) : amount(r.short));
      return;
    }
  }
  const [first, ...others] = r.refused;
  if (first) {
    // one reason for all of them, or the list in Output
    const same = others.every((f) => f.code === first.code);
    failed(r.refused.length, first.name, same ? fixFor(first.code) : t("import.mixed.fix"));
  }
  if (!r.ok) return;
  const fresh = r.files.filter((f) => !f.already).length;
  // clips show themselves; an asset alone shows nowhere yet
  if (run.clips === 0 && r.files.length > 0)
    toast(
      fresh > 0
        ? t("import.done", { count: fresh })
        : t("import.already", { count: r.files.length }),
      fresh > 0 ? "ok" : "info",
    );
  const moving = r.files.filter((f) => f.kind === "image" && f.moving).length;
  if (moving > 0) toast(t("import.moving", { count: moving }), "warn");
}

// ---- the jobs main runs ----

/** A job shorter than this isn't shown. */
export const SHOW_JOB_AFTER_MS = 500;
let jobs: readonly ShownJob[] = [];
let shown: readonly ShownJob[] = [];
const listeners = new Set<() => void>();
/** Known jobs: true once one has run long enough to show. */
const ripe = new Map<number, boolean>();

function showJobs(): void {
  const next = jobs.filter((j) => ripe.get(j.id));
  if (next.length === 0 && shown.length === 0) return;
  const tell = () => {
    shown = next;
    notifyAll(listeners, "import job listener");
  };
  // its Cancel button goes with the last job: the keyboard mustn't
  if (next.length === 0) keepFocusAcross(tell);
  else tell();
}

export const shownJobs = (): readonly ShownJob[] => shown;
export function subscribeJobs(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** What all of them do now, and how far they are together. */
export function importWords(list: readonly ShownJob[]) {
  // photos and bytes don't add up: while some job converts, only those count
  const converting = list.filter((j) => j.step === "converting");
  const counted = converting.length > 0 ? converting : list;
  const total = counted.reduce((sum, j) => sum + j.total, 0);
  const done = counted.reduce((sum, j) => sum + j.done, 0);
  const percent = total > 0 ? Math.floor((done / total) * 100) : 0;
  return converting.length > 0
    ? { what: t("import.converting"), how: t("import.convertingPercent", { percent }) }
    : { what: t("import.progress"), how: t("import.percent", { percent }) };
}
export function cancelImports(list: readonly ShownJob[]): void {
  for (const j of list) void window.kinetic.imports.cancel(j.id);
}

/** Connects the page to main's imports. */
export function connectImports(): () => void {
  const { imports } = window.kinetic;
  const offWrite = imports.onWrite((w) => {
    void addImported(runs.get(w.run), w.sessionId, w.calls, w.files).then(
      (made) => imports.written(w.id, made),
      (e: unknown) => {
        imports.written(w.id, false);
        reportFailure({ id: "file.import", title: t("command.file.import") }, e);
      },
    );
  });
  const offJobs = imports.onJobs((list) => {
    for (const { id } of list) {
      if (ripe.has(id)) continue;
      ripe.set(id, false);
      setTimeout(() => {
        if (!ripe.has(id)) return;
        ripe.set(id, true);
        showJobs();
      }, SHOW_JOB_AFTER_MS);
    }
    for (const id of ripe.keys()) if (!list.some((j) => j.id === id)) ripe.delete(id);
    jobs = list;
    showJobs();
  });
  return () => {
    offWrite();
    offJobs();
  };
}

export const importCommand = (): Command => ({
  id: "file.import",
  get title() {
    return t("command.file.import");
  },
  get does() {
    return t("command.file.import.does");
  },
  category: "Add",
  shortcut: "Ctrl+I",
  opens: true,
  needsProject: true,
  run: () => chooseAndImport(),
});
