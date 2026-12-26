/**
 * Importing files in the app, for every way in (Import Files…, a drop, the Add menu): main copies
 * them (main/app-import.ts), then asks the page to add them (`addImported`), so an import is one
 * entry of the history, with the clips it makes where a place on the Timeline was pointed at.
 * It waits for a drag to end first: another change would end the drag. Afterwards a toast says
 * what the Timeline doesn't show, and Output names each refused file and why.
 * Find File… is an import too: main gives the files to assets whose own are missing. So is
 * Replace File…, for one asset whose file is there.
 */
import { type Asset, createOperationContext, type SetAssetPathPayload } from "@kinetic/project";
import { roomToFree } from "../shared/disk-room.js";
import type {
  ImportAnswer,
  ImportedAsset,
  ImportSource,
  ImportWrite,
  Relink,
  ShownJob,
} from "../shared/imports.js";
import { oneLine } from "../shared/one-line.js";
import { assetFiles } from "../shared/relink.js";
import { replaceSelection } from "../shared/selection.js";
import { t, type UiText, userText } from "../shared/strings/index.js";
import { busyElsewhere, type Whereabouts, whereabouts } from "./busy-elsewhere.js";
import { type MissingFile, missingFiles } from "./checks/missing-file.js";
import { reportFailure } from "./command-errors.js";
import type { Command } from "./commands/registry.js";
import { applyBatch, awaitedAssets, unsavedCount } from "./history.js";
import { notifyAll } from "./listeners.js";
import { keepFocusAcross } from "./look/kit/focus-modality.js";
import { appendOutput } from "./output/log.js";
import { chosenAsset } from "./panels/assets/chosen.js";
import { isOnScreen } from "./panels/on-screen.js";
import { newClipLength, newTrack } from "./panels/timeline/add-clip.js";
import { sayClipAdded, sayClipsAdded } from "./panels/timeline/clip-added.js";
import { clipsOf } from "./panels/timeline/model/import-clips.js";
import type { PointerPlace } from "./panels/timeline/model/landing.js";
import { currentTimelineModel } from "./panels/timeline/use-model.js";
import { timelineViewport } from "./panels/timeline/viewport-handle.js";
import { setProjectSelection } from "./selection.js";
import { useStore } from "./store.js";
import { videoSizeOf } from "./video-size.js";
import { whenQuiet } from "./when-quiet.js";

/** The asset a picked file is for, named as its old file: `missing` when that is to be found again,
    else it is replaced. */
type Into = MissingFile & Pick<Relink, "missing">;

const currentFiles = () => assetFiles(useStore.getState().project?.load.project);

type Relinking = Into & {
  before: ReturnType<typeof assetFiles>;
  /** The path given to this asset, absent when its own file came back. */
  after?: string;
};

/** The picker, copying and waiting for a drag all leave time for a reload. Check only the
    assets that will get files, including any others found alongside the one picked. */
function stillFor(
  { before, missing }: Relinking,
  files: readonly { asset: string; kind: unknown }[],
): Asset[] | undefined {
  const now = currentFiles();
  const targets: Asset[] = [];
  const lost = missing
    ? new Set([...missingFiles(useStore.getState()).values()].map((f) => f.asset))
    : undefined;
  for (const { asset, kind } of files) {
    const was = before.get(asset);
    const current = now.get(asset);
    if (
      was &&
      was.type === kind &&
      current?.path === was.path &&
      current.type === kind &&
      (!lost || lost.has(asset))
    ) {
      targets.push(was);
    } else {
      failed(1, undefined, t("import.assetChanged.fix"));
      return;
    }
  }
  return targets;
}

/** An import the page asked for. `place`: where its clips go; none are made without one. `into`:
    the asset that gets the file. */
interface Run extends Whereabouts {
  place?: PointerPlace | undefined;
  into?: Relinking;
  /** The change was made. */
  added: boolean;
  /** How many clips it made. */
  clips: number;
}
let lastRun = 0;
const runs = new Map<number, Run>();

/** Asks for files in the system's file dialog. How many: none when it was canceled, or another
    project opened behind it. */
async function choose(title: UiText<"title">, relink?: Relink): Promise<number> {
  const asked = useStore.getState().project?.sessionId;
  if (asked === undefined) return 0;
  const count = await window.kinetic.imports.choose(title, relink);
  return useStore.getState().project?.sessionId === asked ? count : 0;
}

/** Import Files…: the system's file dialog, then the import. Returns the ids of the assets it
    added. */
export async function chooseAndImport(place?: PointerPlace): Promise<string[]> {
  const count = await choose(t("import.choose"));
  return count === 0 ? [] : importFiles(count, "dialog", place);
}

/** Asks for the file and has main give it to its asset. Its expected path on success. */
async function relink(target: Into): Promise<string | undefined> {
  const into: Relinking = { ...target, before: currentFiles() };
  const { asset, missing } = into;
  const shown = into.before.get(asset);
  if (!shown || shown.type !== into.type) {
    failed(1, undefined, t("import.assetChanged.fix"));
    return;
  }
  const line = oneLine(into.name, Number.POSITIVE_INFINITY);
  // cut at its start: files of one name differ in the last folders
  const file = userText(line.length <= 64 ? line : `…${line.slice(-63)}`);
  const title = missing ? t("import.find.title", { file }) : t("import.replace.title", { file });
  const count = await choose(title, { asset, missing, path: shown.path, type: shown.type });
  if (!count || !stillFor(into, [{ asset, kind: into.type }])) return;
  if (!(await start(count, "dialog", { into }))) return;
  return into.after ?? into.before.get(asset)?.path;
}

/** Replace File…: asks for another file for an asset. Its clips keep all they have, a sound's its
    length: past the end of a shorter one it is silent, as where a clip is pulled longer. */
export async function replaceFile(file: MissingFile): Promise<void> {
  await relink({ ...file, missing: false });
}

/** Find File…: asks for a missing file and gives it to its asset, and main finds the others that
    moved along with it (main/moved-files.ts). True once Live Checks has it as missing no more. */
export async function findFile(file: MissingFile): Promise<boolean> {
  // Live Checks can still have the old path's finding while the new file is being read.
  if (awaitedAssets().includes(file.asset)) return false;
  const session = useStore.getState().project?.sessionId;
  const path = await relink({ ...file, missing: true });
  if (path === undefined) return false;
  return new Promise((settle) => {
    const look = () => {
      const s = useStore.getState();
      const current = assetFiles(s.project?.load.project).get(file.asset);
      const same =
        s.project?.sessionId === session && current?.path === path && current.type === file.type;
      if (same && [...missingFiles(s).values()].some((m) => m.asset === file.asset)) return;
      off();
      settle(same);
    };
    const off = useStore.subscribe(look);
    look();
  });
}

/** Imports the `count` files just chosen or dropped into the open project. Of a drop, call it
    while the event is handled: main forgets the files after it. Returns the new assets' ids. */
export async function importFiles(
  count: number,
  from: ImportSource,
  place?: PointerPlace,
): Promise<string[]> {
  const files = (await start(count, from, { place })) ?? [];
  return files.flatMap((f) => (f.already ? [] : [f.asset]));
}

/** Has main import them. The files of the assets that were added or changed, and of those the
    project had already; undefined when nothing came of it, which was said. */
async function start(
  count: number,
  from: ImportSource,
  o: Pick<Run, "place" | "into">,
): Promise<readonly ImportedAsset[] | undefined> {
  const project = useStore.getState().project;
  if (project?.sessionId === undefined) return;
  if (project.load.readOnly) {
    failed(count, undefined, t("import.readOnly.fix"));
    return;
  }
  const id = ++lastRun;
  const run: Run = {
    ...o,
    ...whereabouts(),
    added: false,
    clips: 0,
  };
  runs.set(id, run);
  try {
    const r = await window.kinetic.imports.run(id, project.sessionId, from);
    // all of them were in the project already: only their clips are new
    if (r.ok && !run.added && o.place) await addImported(run, project.sessionId, [], r.files);
    report(r, run, count);
    return r.ok ? r.files : undefined;
  } catch (e) {
    reportFailure(commandOf(run), e);
    return;
  } finally {
    runs.delete(id);
  }
}

/** The command an import is of; `label` names its entry in the History. */
function commandOf(run: Run | undefined) {
  if (!run?.into) {
    const label = "command.file.import" as const;
    return { id: "file.import", title: t("command.file.import"), label };
  }
  return run.into.missing
    ? { id: "file.find", title: t("command.file.find"), label: "command.file.find" as const }
    : {
        id: "assets.replace",
        title: t("command.assets.replace"),
        label: "command.assets.replace" as const,
      };
}

/** Adds what was copied (`calls`) and the clips, as one change. False when it wasn't made. */
async function addImported(
  run: Run | undefined,
  sessionId: number,
  calls: ImportWrite["calls"],
  files: ImportWrite["files"],
  choice?: ImportWrite["choice"],
): Promise<boolean> {
  await whenQuiet();
  const project = useStore.getState().project;
  if (!project || project.sessionId !== sessionId) return false;
  const targets = run?.into && stillFor(run.into, files);
  const relink =
    targets && choice && choice.missing === run?.into?.missing
      ? { files: targets, choice }
      : undefined;
  if (!relink && calls.some((c) => c.type === "setAssetPath")) return false;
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
  const { label } = commandOf(run);
  if (!(await applyBatch(all, { by: "you", label, ...(relink ? { relink } : {}) }))) return false;
  if (run) {
    // The file picked is first, ahead of any others that moved with it.
    if (run.into && calls[0]) run.into.after = (calls[0].payload as SetAssetPathPayload).path;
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
function fixFor(code: string, into?: Into): UiText<"errorFix"> {
  switch (code) {
    case "import.otherKind":
      if (into?.type === "image") return t("import.otherKind.image");
      return into?.type === "audio" ? t("import.otherKind.audio") : t("import.otherKind.font");
    case "import.folder":
      return t("import.folder.fix");
    case "import.notFound":
      return t("import.notFound.fix");
    case "import.unreadable":
      return t("import.unreadable.fix");
    case "import.changed":
      return t("import.changed.fix");
    case "conflict.changedSince":
      return unsavedCount() ? t("import.assetChanged.retry") : t("import.assetChanged.fix");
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

function failed(
  count: number,
  name: string | undefined,
  fix: UiText<"errorFix">,
  into?: Into,
): void {
  const one = (file: string) =>
    into
      ? t("import.find.failed", { file: userText(file) })
      : t("import.failed.whatOne", { file: userText(file) });
  const what =
    count === 1 && name !== undefined ? one(oneLine(name, 32)) : t("import.failed.what", { count });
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
      const fix = r.short === undefined ? fixFor(code, run.into) : amount(r.short);
      failed(asked, r.refused[0]?.name, fix, run.into);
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
  const done = () => {
    if (!run.into) return t("import.done", { count: fresh });
    return run.into.missing
      ? t("import.found", { count: fresh })
      : t("import.replaced", { file: userText(oneLine(run.into.name, 32)) });
  };
  // clips show themselves; an asset alone shows only in the Assets panel, which may be closed
  if (run.clips === 0 && r.files.length > 0)
    toast(
      fresh > 0 ? done() : t("import.already", { count: r.files.length }),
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
    const run = runs.get(w.run);
    void addImported(run, w.sessionId, w.calls, w.files, w.choice).then(
      (made) => imports.written(w.id, made),
      (e: unknown) => {
        imports.written(w.id, false);
        reportFailure(commandOf(run), e);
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
  run: async () => void (await chooseAndImport()),
});

/** Find File… for the asset chosen in the Assets panel when its file is missing, else for the first
    missing one. In no menu: there it couldn't say which one it means. */
export const findFileCommand = (): Command => {
  const first = () => {
    const awaited = awaitedAssets();
    const all = [...missingFiles(useStore.getState()).values()].filter(
      (file) => !awaited.includes(file.asset),
    );
    const chosen = isOnScreen("assets") ? chosenAsset()?.id : undefined;
    return all.find((file) => file.asset === chosen) ?? all[0];
  };
  return {
    id: "file.find",
    get title() {
      return t("command.file.find");
    },
    get does() {
      return t("command.file.find.does", { file: userText(first()?.name ?? "") });
    },
    category: "File",
    keywords: ["missing", "locate", "relink"],
    menu: false,
    opens: true,
    needsProject: true,
    when: () => first() !== undefined,
    run: async () => {
      const file = first();
      if (file) await findFile(file);
    },
  };
};
