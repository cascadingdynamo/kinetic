import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  PreviewRecovery,
  RenderRecovery,
  recoveryFile,
  verifiedDraw,
  WindowRestarts,
} from "../../src/main/render-recovery.js";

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
