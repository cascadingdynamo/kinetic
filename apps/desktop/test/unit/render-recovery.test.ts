import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadProjectFolder } from "../../src/main/project-folder.js";
import {
  PreviewRecovery,
  RenderRecovery,
  recoveryFile,
  verifiedDraw,
  WindowRestarts,
} from "../../src/main/render-recovery.js";
import { SnapshotSession } from "../../src/main/snapshot-session.js";
import { ProjectSnapshots } from "../../src/main/snapshots.js";
import type { ProjectPayload } from "../../src/shared/bridge.js";
import { useStore } from "../../src/ui/store.js";
import { copyExample } from "../helpers/example.js";

let profile: string;
let file: string;
let memory: RenderRecovery;
const first = { clipId: "first", frame: 2, component: "Box" };
const second = { clipId: "second", frame: 1, component: "Label" };
beforeEach(() => {
  profile = mkdtempSync(join(tmpdir(), "kinetic-recovery-"));
  file = recoveryFile(profile, "code");
  memory = new RenderRecovery(profile);
});
afterEach(() => rmSync(profile, { force: true, recursive: true }));

function payload(fps = 30, duration = 4, code = "code", writes = 2): ProjectPayload {
  return {
    dir: profile,
    name: "test",
    reason: "reload",
    changed: [],
    problems: [],
    writes,
    load: {
      componentCode: code,
      assets: [],
      project: {
        schemaVersion: 3,
        settings: { width: 16, height: 16, fps, durationFrames: 4, background: "#000000" },
        assets: [],
        tracks: [
          {
            id: "t",
            name: "T",
            kind: "visual",
            clips: [{ id: first.clipId, component: first.component, from: 0, duration, props: {} }],
          },
        ],
      },
    },
  };
}

it.each([
  ["invalid settings", 0, 4, 2],
  ["invalid clip", 30, -1, 2],
  ["stale read", 30, 4, 1],
] as const)(
  "keeps the drawable project's authority and retry after a reload with %s",
  (_, fps, duration, writes) => {
    const store = useStore.getState;
    const preview = new PreviewRecovery(memory, (id, state) => store().setRenderState(id, state));
    try {
      store().applyPayload(preview.attach({ ...payload(), reason: "open" }));
      const id = store().project?.load.previewId;
      expect(id).toBeDefined();
      const next = preview.attach(payload(fps, duration, "replacement", writes));
      // The page's write gate discards an old read.
      if (writes >= 2) store().applyPayload(next);
      expect(store().project?.load.previewId).toBe(id);
      new RenderRecovery(profile).lost(file, first);
      preview.refresh(file);
      expect(store().clipErrors).toMatchObject([{ kind: "crashed", clipId: first.clipId }]);
      expect(preview.retry(id, store().project?.load.recovery?.revision, first.clipId)).toBe(true);
      expect(store().clipErrors).toEqual([]);
      store().applyPayload(preview.attach(payload(30, 4, "replacement", 3)));
      expect(store().project?.load.previewId).not.toBe(id);
      new RenderRecovery(profile).lost(file, first);
      preview.refresh(file);
      expect(store().clipErrors).toEqual([]);
    } finally {
      store().closeProject();
    }
  },
);

it("keeps both the crash pause and the invalid reload diagnostic", () => {
  const store = useStore.getState;
  const preview = new PreviewRecovery(memory, (id, state) => store().setRenderState(id, state));
  try {
    memory.lost(file, undefined, true);
    store().applyPayload(preview.attach({ ...payload(), reason: "open" }));
    store().applyPayload(preview.attach(payload(0)));
    expect(store().problems).toContainEqual(
      expect.objectContaining({ code: "schema", file: "project.json" }),
    );
    expect(store().workerProblems).toMatchObject([{ code: "crashed" }]);
  } finally {
    store().closeProject();
  }
});

it("holds the same build in a real snapshot and the live folder, including after edits and a revert", async () => {
  const dir = copyExample(join(profile, "project"));
  const store = new ProjectSnapshots(dir, { kept: () => 4 });
  const session = new SnapshotSession(
    dir,
    store,
    undefined,
    {},
    new PreviewRecovery(memory, vi.fn()),
  );
  const key = async () => {
    const loaded = await loadProjectFolder(dir);
    if (!loaded.componentCode) throw new Error("missing bundle");
    return recoveryFile(dir, loaded.componentCode);
  };
  const original = await key();
  const saved = await store.take("open");
  if (!saved.ok) throw new Error(saved.reason);
  memory.lost(original, first);
  const changed = join(dir, "components", "TitleSlam.ts");
  const bytes = readFileSync(changed);
  writeFileSync(changed, `${bytes.toString()}\n// edited component\n`);
  expect(await key()).not.toBe(original);
  const preview = await session.preview(saved.name);
  if ("refusal" in preview) throw new Error(preview.refusal.message);
  expect(preview.load?.recovery?.crashes).toEqual([first]);
  // Another process can lose the renderer during the final read that verifies the snapshot.
  const read = store.read.bind(store);
  vi.spyOn(store, "read")
    .mockImplementationOnce(read)
    .mockImplementationOnce(async (name) => {
      const files = await read(name);
      new RenderRecovery(profile).lost(original, second);
      return files;
    });
  const again = await session.preview(saved.name);
  if ("refusal" in again) throw new Error(again.refusal.message);
  expect(again.load?.recovery?.crashes).toEqual([first, second]);
  writeFileSync(changed, bytes);
  expect(memory.read(await key())?.crashes).toEqual([first, second]);
});

it("checks for a later hold before starting a snapshot, then tracks it across a live reload", () => {
  const editor = new PreviewRecovery(memory, vi.fn());
  const load = payload().load;
  if (!load) throw new Error("missing load");
  const stale = editor.prepareSnapshot(profile, load);
  new RenderRecovery(profile).lost(file, second);
  expect(editor.beginSnapshot(stale.previewId, 2)).toBe(false);
  const fresh = editor.prepareSnapshot(profile, load);
  expect(editor.beginSnapshot(fresh.previewId, 2)).toBe(true);
  editor.slow(fresh.previewId, first);
  editor.attach(payload(30, 4, "other"));
  editor.lost();
  expect(memory.read(file)?.crashes).toEqual([second, first]);
  expect(memory.read(recoveryFile(profile, "other"))).toBeUndefined();
});

it("does not attribute a draw to an attached document before its worker starts", () => {
  const editor = new PreviewRecovery(memory, vi.fn());
  const id = editor.attach({ ...payload(), reason: "open" }).load?.previewId;
  editor.slow(id, first);
  editor.lost();
  expect(memory.read(file)).toMatchObject({ crashes: [], unknown: 2 });
});

it("ignores a late completion after the reloaded document starts drawing", () => {
  const editor = new PreviewRecovery(memory, vi.fn());
  const old = editor.attach(payload()).load;
  expect(editor.beginPreview(old?.previewId)).toBe(true);
  editor.slow(old?.previewId, first);
  const current = editor.attach(payload(30, 1)).load;
  const newDraw = { ...first, frame: 0 };
  expect(editor.beginPreview(current?.previewId)).toBe(true);
  editor.slow(current?.previewId, newDraw);
  editor.slow(old?.previewId, null);
  editor.lost();
  expect(memory.read(file)?.crashes).toEqual([newDraw]);
});

it("keeps a verified live draw when a different snapshot starts before process loss", () => {
  const editor = new PreviewRecovery(memory, vi.fn());
  const live = editor.attach(payload());
  expect(editor.beginPreview(live.load?.previewId)).toBe(true);
  editor.slow(live.load?.previewId, first);
  const load = payload(30, 4, "snapshot").load;
  if (!load) throw new Error("missing load");
  const copy = editor.prepareSnapshot(profile, load);
  expect(editor.beginSnapshot(copy.previewId, 2)).toBe(true);
  // The newer document no longer draws this clip at frame 2.
  editor.attach(payload(30, 1));
  editor.lost();
  expect(editor.attach(payload()).load?.recovery?.crashes).toEqual([first]);
  expect(memory.read(recoveryFile(profile, "snapshot"))).toBeUndefined();
});

it.each([
  ["a clip it names", first, true],
  ["nothing named", undefined, false],
] as const)(
  "a page lost while a draft is drawn stops only that draft: %s",
  (_, draw, previewDraws) => {
    const editor = new PreviewRecovery(memory, vi.fn());
    const live = editor.attach(payload()).load;
    const same = payload().load;
    const other = payload(30, 3).load;
    if (!live || !same || !other) throw new Error("missing load");
    if (previewDraws) {
      expect(editor.beginPreview(live.previewId)).toBe(true);
      editor.slow(live.previewId, first);
    }
    // the draft shares its folder and code with the project, so it would share the record too
    const prepare = (load: typeof same, version: "draft" | "current" = "draft") =>
      editor.prepareDraft(version, editor.askDraft(version), profile, load);
    const idOf = (p: ReturnType<typeof prepare>) =>
      p && p !== "crashed" ? p.previewId : undefined;
    expect(editor.beginSnapshot(idOf(prepare(payload(30, 2).load ?? same, "current")), 0)).toBe(
      true,
    );
    const id = idOf(prepare(other));
    expect(editor.beginSnapshot(id, 2)).toBe(true);
    if (draw) editor.slow(id, draw);
    editor.lost();
    expect(memory.read(file)).toBeUndefined();
    expect(editor.attach({ ...payload(), reason: "open" }).load?.recovery).toBeUndefined();
    // never the same draft again, but any other choice, and Current
    expect(prepare(other)).toBe("crashed");
    expect(idOf(prepare(same))).toEqual(expect.any(Number));
    expect(idOf(prepare(payload(30, 2).load ?? same, "current"))).toEqual(expect.any(Number));
    // a file of the project changed: it may draw now
    editor.attach(payload());
    expect(idOf(prepare(other))).toEqual(expect.any(Number));
  },
);

/** The review's part of main: an ask and its answer, not begun yet. */
const prepared = (editor: PreviewRecovery, load: ProjectPayload["load"]) => {
  if (!load) throw new Error("missing load");
  const p = editor.prepareDraft("draft", editor.askDraft("draft"), profile, load);
  return p && p !== "crashed" ? p.previewId : p;
};

it("lays a loss to the Preview's own clip when only that one was drawing beside a draft", () => {
  const editor = new PreviewRecovery(memory, vi.fn());
  const live = editor.attach(payload()).load;
  expect(editor.beginPreview(live?.previewId)).toBe(true);
  editor.slow(live?.previewId, first);
  const id = prepared(editor, payload(30, 3).load);
  expect(editor.beginSnapshot(id, 2)).toBe(true);
  editor.slow(id, second);
  editor.slow(id, null);
  editor.lost();
  expect(memory.read(file)).toMatchObject({ crashes: [first], unknown: 0 });
  expect(prepared(editor, payload(30, 3).load)).toEqual(expect.any(Number));
});

it.each(["before it began", "after a newer ask", "after it ended", "after the review closed"])(
  "a page lost around a draft's drawing pauses nothing and holds no draft: %s",
  (when) => {
    const now = vi.spyOn(performance, "now").mockReturnValue(1000);
    try {
      const editor = new PreviewRecovery(memory, vi.fn());
      const open = () => editor.attach({ ...payload(), reason: "open" });
      open();
      const lose = (later: number) => {
        const id = prepared(editor, payload(30, 3).load);
        if (when !== "before it began") expect(editor.beginSnapshot(id, 2)).toBe(true);
        if (when === "after a newer ask") editor.askDraft("draft");
        if (when === "after it ended") editor.endSnapshot(id);
        if (when === "after the review closed") editor.endDrafts();
        now.mockReturnValue(performance.now() + later);
        editor.lost();
        open();
      };
      lose(4000);
      expect(memory.read(file)).toBeUndefined();
      expect(prepared(editor, payload(30, 3).load)).toEqual(expect.any(Number));
      // the next loss has no draft near it
      editor.endDrafts();
      open();
      editor.lost();
      expect(memory.read(file)?.unknown).toBe(2);
      if (when === "before it began") return;
      // long after, it is the Preview's
      rmSync(join(profile, file));
      open();
      lose(6000);
      expect(memory.read(file)?.unknown).toBe(2);
    } finally {
      now.mockRestore();
    }
  },
);

it("doesn't hold Current for a loss just after the draft beside it ended", () => {
  const editor = new PreviewRecovery(memory, vi.fn());
  editor.attach(payload());
  const load = payload(30, 2).load;
  if (!load) throw new Error("missing load");
  const current = () => editor.prepareDraft("current", editor.askDraft("current"), profile, load);
  const shown = current();
  expect(editor.beginSnapshot(shown && shown !== "crashed" && shown.previewId, 0)).toBe(true);
  editor.endSnapshot(prepared(editor, payload(30, 3).load));
  editor.lost();
  expect(memory.read(file)).toBeUndefined();
  expect(current()).toMatchObject({ previewId: expect.any(Number) });
});

it("still lays a loss to a saved copy that began right after a draft ended", () => {
  const editor = new PreviewRecovery(memory, vi.fn());
  editor.attach(payload());
  editor.endSnapshot(prepared(editor, payload(30, 3).load));
  const load = payload(30, 4, "snapshot").load;
  if (!load) throw new Error("missing load");
  expect(editor.beginSnapshot(editor.prepareSnapshot(profile, load).previewId, 1)).toBe(true);
  editor.lost();
  expect(memory.read(recoveryFile(profile, "snapshot"))?.unknown).toBe(2);
  expect(memory.read(file)).toBeUndefined();
});

it.each(["both", "retracted", "wrong frame"] as const)(
  "checks each pending draw separately when Preview and a snapshot overlap (%s)",
  (which) => {
    const editor = new PreviewRecovery(memory, vi.fn());
    const live = editor.attach(payload()).load;
    const load = payload(30, 4, "snapshot").load;
    if (!load || !live) throw new Error("missing load");
    const copy = editor.prepareSnapshot(profile, load);
    expect(editor.beginSnapshot(copy.previewId, 1)).toBe(true);
    expect(editor.beginPreview(live.previewId)).toBe(true);
    const older = { ...first, frame: 1 };
    editor.slow(copy.previewId, older);
    editor.slow(live.previewId, first);
    if (which === "retracted") editor.slow(live.previewId, null);
    if (which === "wrong frame") editor.slow(copy.previewId, first);
    editor.lost();
    expect(memory.read(file)?.crashes).toEqual(which === "retracted" ? undefined : [first]);
    expect(memory.read(recoveryFile(profile, "snapshot"))?.crashes).toEqual(
      which === "wrong frame" ? undefined : [older],
    );
  },
);

it("a closed session's final read cannot replace the next snapshot's active draw", async () => {
  const editor = new PreviewRecovery(memory, vi.fn());
  const dir = copyExample(join(profile, "project"));
  const store = new ProjectSnapshots(dir, { kept: () => 4 });
  const session = new SnapshotSession(dir, store, undefined, {}, editor);
  const saved = await store.take("open");
  if (!saved.ok) throw new Error(saved.reason);
  const read = store.read.bind(store);
  vi.spyOn(store, "read")
    .mockImplementationOnce(read)
    .mockImplementationOnce(async (name) => {
      const files = await read(name);
      session.discardPreview();
      const load = payload().load;
      if (!load) throw new Error("missing load");
      const copy = editor.prepareSnapshot(profile, load);
      editor.beginSnapshot(copy.previewId, 2);
      editor.slow(copy.previewId, first);
      return files;
    });
  expect(await session.preview(saved.name)).toMatchObject({
    refusal: { code: "snapshot.expired" },
  });
  editor.lost();
  expect(memory.read(file)?.crashes).toEqual([first]);
});

it("tries a clean start screen after three reloads, then stops if even that fails", () => {
  const restarts = new WindowRestarts();
  expect(Array.from({ length: 5 }, () => restarts.next())).toEqual([
    "reload",
    "reload",
    "reload",
    "close-project",
    "stop",
  ]);
});

it("another project gets its own restarts after the failing project closes", () => {
  const restarts = new WindowRestarts();
  for (let i = 0; i < 3; i++) expect(restarts.next()).toBe("reload");
  expect(restarts.next()).toBe("close-project");
  restarts.projectClosed();
  expect(restarts.next()).toBe("reload");
});

it("checks the draw against the project length as well as the clip range", () => {
  const project = {
    schemaVersion: 3,
    settings: { width: 16, height: 16, fps: 30, durationFrames: 2, background: "#000000" },
    assets: [],
    tracks: [
      {
        id: "t",
        name: "T",
        kind: "visual",
        clips: [{ id: first.clipId, component: first.component, from: 0, duration: 3, props: {} }],
      },
    ],
  };
  expect(verifiedDraw(project, { ...first, frame: 1 })).toEqual({ ...first, frame: 1 });
  expect(verifiedDraw(project, first)).toBeUndefined();
  expect(verifiedDraw(project, { ...first, frame: 1, component: "other" })).toBeUndefined();
});

it("combines losses from two processes and refuses a stale retry", () => {
  const other = new RenderRecovery(profile);
  memory.lost(file, first);
  const old = memory.read(file);
  if (!old) throw new Error("missing first loss");
  other.lost(file, second);
  expect(memory.retry(file, old.revision)).toBeUndefined();
  const both = memory.read(file);
  expect(both?.crashes).toEqual([first, second]);
  if (!both) throw new Error("missing second loss");
  expect(memory.retry(file, both.revision, first.component)?.crashes).toEqual([second]);
  memory.lost(file, undefined, true);
  const paused = other.read(file);
  if (!paused) throw new Error("missing pause");
  expect(memory.retry(file, paused.revision, null)).toMatchObject({
    crashes: [second],
    unknown: 0,
  });
  expect(memory.retry(file, paused.revision)).toBeUndefined();
});

it("a failed save, a stale request or an empty record cannot grant a watchdog retry", () => {
  const other = new RenderRecovery(profile);
  memory.lost(file, first);
  const held = memory.read(file);
  if (!held) throw new Error("missing loss");
  const lock = join(profile, ".kinetic");
  // The existing lock folder is in use by another writer.
  rmSync(lock, { recursive: true, force: true });
  writeFileSync(lock, "locked");
  expect(memory.retry(file, held.revision, first.component)).toBeUndefined();
  expect(other.read(file)).toEqual(held);
  rmSync(lock);
  const released = other.retry(file, held.revision, first.component);
  if (!released) throw new Error("did not retry");
  expect(memory.retry(file, held.revision, first.component)).toBeUndefined();
  expect(memory.retry(file, released.revision)).toBeUndefined();
  expect(memory.read(file)).toEqual(released);
});

it("remembers only the most recent retry per component since the last palette retry", () => {
  for (const draw of [first, second, first]) {
    memory.lost(file, draw);
    const state = memory.read(file);
    if (!state || !memory.retry(file, state.revision, draw.component))
      throw new Error("did not retry");
  }
  const stored = memory.read(file);
  expect(stored?.retries).toEqual(
    [second, first].map(({ component }) => ({ component, revision: expect.any(String) })),
  );
  memory.lost(file, first);
  const last = memory.read(file);
  if (!last) throw new Error("missing hold");
  const released = memory.retry(file, last.revision);
  expect(released?.retries).toEqual([{ component: null, revision: released?.revision }]);
});

it("does not redraw Preview for a host's first unknown loss or a missing record", () => {
  const publish = vi.fn();
  const preview = new PreviewRecovery(memory, publish);
  preview.attach({
    dir: profile,
    name: "test",
    reason: "open",
    load: { project: {}, componentCode: "code", assets: [] },
    changed: [],
    problems: [],
  });
  const other = new RenderRecovery(profile);
  other.lost(file, undefined);
  preview.refresh(file);
  expect(publish).not.toHaveBeenCalled();
  other.lost(file, undefined);
  preview.refresh(file);
  expect(publish).toHaveBeenCalledExactlyOnceWith(1, expect.objectContaining({ unknown: 2 }));
  rmSync(join(profile, file));
  preview.refresh(file);
  expect(publish).toHaveBeenCalledOnce();
});

it("a timeout retry cannot clear an unseen crash or reset the host's loss count", () => {
  const other = new RenderRecovery(profile);
  const preview = new PreviewRecovery(memory, vi.fn());
  const id = preview.attach({ ...payload(), reason: "open" }).load?.previewId;
  const timeout = { timedOut: first.clipId };
  other.lost(file, undefined);
  expect(preview.retry(id, undefined, timeout)).toBe(false);
  expect(preview.retry(id, other.read(file)?.revision, timeout)).toBe(true);
  const previous = other.read(file);
  expect(previous?.unknown).toBe(1);
  other.lost(file, undefined);
  expect(preview.retry(id, previous?.revision, timeout)).toBe(false);
  expect(preview.retry(id, other.read(file)?.revision, timeout)).toBe(false);
  expect(other.read(file)?.unknown).toBe(2);
});

it("allows a local Preview timeout retry when the profile is unwritable", () => {
  writeFileSync(join(profile, ".kinetic"), "locked");
  const publish = vi.fn();
  const preview = new PreviewRecovery(memory, publish);
  const id = preview.attach({ ...payload(), reason: "open" }).load?.previewId;
  expect(preview.retry(id, undefined, { timedOut: first.clipId })).toBe(true);
  expect(publish).toHaveBeenCalledExactlyOnceWith(
    id,
    expect.objectContaining({ crashes: [], unknown: 0 }),
  );
  expect(new RenderRecovery(profile).read(file)).toBeUndefined();
});

it("keeps a loss in memory when the profile lock is unavailable, and lets its user retry", () => {
  writeFileSync(join(profile, ".kinetic"), "locked");
  memory.lost(file, first);
  const held = memory.read(file);
  expect(held?.crashes).toEqual([first]);
  if (!held) throw new Error("missing local loss");
  expect(memory.retry(file, held.revision, first.component)?.crashes).toEqual([]);
  expect(memory.read(file)?.crashes).toEqual([]);
  expect(readFileSync(join(profile, ".kinetic"), "utf8")).toBe("locked");
});

it("keeps another process's later loss after the profile becomes writable again", () => {
  const other = new RenderRecovery(profile);
  const lock = join(profile, ".kinetic");
  writeFileSync(lock, "locked");
  memory.lost(file, first);
  const old = memory.read(file);
  if (!old) throw new Error("missing local loss");
  rmSync(lock);
  other.lost(file, second);
  expect(memory.retry(file, old.revision)).toBeUndefined();
  expect(memory.read(file)?.crashes).toEqual(expect.arrayContaining([first, second]));
  expect(other.read(file)?.crashes).toEqual([second]);
});

it("adds only unsaved losses when another process changes the durable record", () => {
  const other = new RenderRecovery(profile);
  other.lost(file, undefined);
  other.lost(file, first);
  const durable = other.read(file);
  if (!durable) throw new Error("missing durable loss");
  const lock = join(profile, ".kinetic");
  rmSync(lock, { recursive: true });
  writeFileSync(lock, "locked");
  memory.lost(file, second);
  const held = memory.read(file);
  expect(held).toMatchObject({ unknown: 1, crashes: [first, second] });
  rmSync(lock);
  const released = other.retry(file, durable.revision, first.component);
  expect(released).toMatchObject({ unknown: 1, crashes: [] });
  const next = memory.read(file);
  expect(next).toMatchObject({ unknown: 1, crashes: [second], retries: released?.retries });
  expect(next?.revision).not.toBe(held?.revision);
  expect(memory.read(file)).toEqual(next);
  memory.lost(file, undefined);
  expect(other.read(file)).toMatchObject({ unknown: 2, crashes: [second] });
});

it("counts an unsaved unknown loss once on each newer disk revision", () => {
  const other = new RenderRecovery(profile);
  const lock = join(profile, ".kinetic");
  writeFileSync(lock, "locked");
  memory.lost(file, undefined);
  rmSync(lock);
  for (const draw of [first, second]) {
    other.lost(file, draw);
    expect(memory.read(file)?.unknown).toBe(1);
  }
  other.lost(file, undefined);
  expect(memory.read(file)?.unknown).toBe(2);
});

it("a local timeout retry does not copy the disk's unknown count into this session", () => {
  const other = new RenderRecovery(profile);
  other.lost(file, undefined);
  const lock = join(profile, ".kinetic");
  rmSync(lock, { recursive: true });
  writeFileSync(lock, "locked");
  const retry = memory.retry(file, other.read(file)?.revision, undefined, true);
  expect(retry).toMatchObject({ unknown: 1 });
  expect(memory.read(file)).toEqual(retry);
  rmSync(lock);
  other.lost(file, first);
  expect(memory.read(file)).toMatchObject({ unknown: 1, crashes: [first] });
});

it("an unreadable record stops rendering without following a link", () => {
  const keep = join(profile, "unrelated");
  writeFileSync(keep, "keep");
  symlinkSync(keep, join(profile, file));
  const bad = memory.read(file);
  expect(bad?.unknown).toBe(2);
  if (!bad) throw new Error("missing pause");
  expect(memory.retry(file, bad.revision)).toBeUndefined();
  memory.lost(file, first);
  expect(readFileSync(keep, "utf8")).toBe("keep");
});
