/** The page waits for project writes, never for unsaved component files or a playback setting. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SoundAnswer } from "../../src/shared/bridge.js";
import { soundKey } from "../../src/shared/sound-check.js";
import { userText } from "../../src/shared/strings/index.js";
import { registerCommand, runCommand } from "../../src/ui/commands/registry.js";
import { registerSoundCommands } from "../../src/ui/panels/sound/commands.js";
import { isOutdated } from "../../src/ui/panels/sound/reading.js";
import { useStore } from "../../src/ui/store.js";

const pending = vi.hoisted(() => vi.fn());
const unsaved = vi.hoisted(() => vi.fn());
vi.mock("../../src/ui/history.js", () => ({
  changesAnsweredInTime: pending,
  unsavedCount: unsaved,
}));

const doc = (clip = {}, track = {}, settings = {}) => ({
  schemaVersion: 3,
  settings: {
    width: 100,
    height: 100,
    fps: 30,
    durationFrames: 90,
    background: "#000000",
    ...settings,
  },
  assets: [{ id: "s", type: "audio", path: "assets/tone.wav" }],
  tracks: [
    {
      id: "a",
      name: "Voice",
      kind: "audio",
      ...track,
      clips: [{ id: "c", asset: "s", from: 2, duration: 60, volume: 0.5, ...clip }],
    },
  ],
});
const tokens = { s: "version" };
const key = soundKey(doc(), tokens);
const ready = { check: { fps: 30, frames: 90, sound: null }, key };
const open = (sessionId = 1) =>
  useStore.getState().applyPayload({
    reason: "open",
    sessionId,
    name: "p",
    dir: "/p",
    changed: [],
    problems: [],
    writes: 0,
    waveSources: tokens,
    load: { project: doc(), componentCode: "", assets: [] },
  });
const shown = () => useStore.getState().sound;
const change = (p: unknown) => useStore.getState().showDocument(p);
const measure = vi.fn();
const cancel = vi.fn();
const show = vi.fn();
const offProgress = vi.fn();
let progress: (run: number, done: number, total: number) => void;
let off: () => void;
beforeEach(() => {
  vi.clearAllMocks();
  pending.mockResolvedValue(true);
  unsaved.mockReturnValue(0);
  measure.mockResolvedValue(ready);
  cancel.mockResolvedValue(undefined);
  vi.stubGlobal("window", {
    kinetic: {
      sound: {
        measure,
        cancel,
        onProgress: (fn: typeof progress) => {
          progress = fn;
          return offProgress;
        },
      },
    },
  });
  const offShow = registerCommand({
    id: "window.show.sound",
    title: userText("Show Sound"),
    category: "Window",
    run: show,
  });
  const offCommands = registerSoundCommands();
  off = () => {
    offShow();
    offCommands();
  };
  open();
});
afterEach(() => {
  off();
  useStore.getState().closeProject();
  vi.unstubAllGlobals();
});

const start = () => runCommand("sound.measure");

it("opens Sound, measures on request only and keeps the previous reading on Cancel", async () => {
  expect(measure).not.toHaveBeenCalled();
  await start();
  expect(show).toHaveBeenCalledOnce();
  expect(shown()?.answer).toEqual(ready);
  const started = Promise.withResolvers<number>();
  const late = Promise.withResolvers<SoundAnswer>();
  measure.mockImplementationOnce((_session, run) => {
    started.resolve(run);
    return late.promise;
  });
  const second = start();
  const run = await started.promise;
  progress(run - 1, 1, 2);
  expect(shown()?.percent).toBe(0);
  progress(run, 1, 4);
  expect(shown()?.percent).toBe(25);
  await start();
  expect(measure).toHaveBeenCalledTimes(2);
  await runCommand("sound.cancel");
  expect(cancel).toHaveBeenCalledWith(1, run);
  expect(shown()).toMatchObject({ status: "canceled", answer: ready });
  late.resolve({ problem: "failed" });
  await second;
  expect(offProgress).toHaveBeenCalledTimes(2);
  expect(shown()?.answer).toEqual(ready);
});

it.each(["late", "refused"])("doesn't start for a %s write", async (how) => {
  if (how === "late") pending.mockResolvedValueOnce(false);
  else unsaved.mockReturnValue(1);
  await start();
  expect(measure).not.toHaveBeenCalled();
  expect(shown()?.answer).toEqual({ problem: "unsaved" });
});

it.each(["cancel", "close", "switch"])(
  "%s during a pending save prevents a late start",
  async (how) => {
    const blocked = Promise.withResolvers<boolean>();
    pending.mockReturnValueOnce(blocked.promise);
    const first = start();
    expect(shown()?.status).toBe("running");
    if (how === "cancel") await runCommand("sound.cancel");
    if (how === "close") useStore.getState().closeProject();
    if (how === "switch") open(2);
    blocked.resolve(true);
    await first;
    expect(measure).not.toHaveBeenCalled();
    if (how !== "cancel") expect(shown()).toBeNull();
  },
);

it("drops a late reading and progress after reopening the same folder", async () => {
  const started = Promise.withResolvers<number>();
  const late = Promise.withResolvers<SoundAnswer>();
  measure.mockImplementationOnce((_session, run) => {
    started.resolve(run);
    return late.promise;
  });
  const first = start();
  const run = await started.promise;
  open(2);
  progress(run, 1, 2);
  late.resolve(ready);
  await first;
  expect(shown()).toBeNull();
  await start();
  expect(shown()?.answer).toEqual(ready);
  useStore.getState().closeProject();
  expect(shown()).toBeNull();
});

it("compares the measured version even when an edit lands after the press and is then undone", async () => {
  const between = doc({ volume: 1 });
  const key = soundKey(between, tokens);
  measure.mockImplementationOnce(async () => {
    change(between);
    return { ...ready, key };
  });
  await start();
  const reading = shown()?.answer;
  if (!reading || !("key" in reading)) throw new Error("no reading");
  expect(isOutdated(useStore.getState().project, reading.key)).toBe(false);
  change(doc());
  expect(isOutdated(useStore.getState().project, reading.key)).toBe(true);
  change(between);
  expect(isOutdated(useStore.getState().project, reading.key)).toBe(false);
  expect(measure).toHaveBeenCalledOnce();
});

it("tracks the end of a fitted picture without checking what's drawn", () => {
  const base = doc({}, {}, { durationFrames: "fit" });
  const withPicture = (duration: number, component = "Title") => ({
    ...base,
    tracks: [
      ...base.tracks,
      {
        id: "picture",
        name: "Picture",
        kind: "visual",
        clips: [{ id: "title", from: 62, duration, component, props: {} }],
      },
    ],
  });
  const measured = soundKey(withPicture(28), tokens);
  change(withPicture(28, ""));
  expect(useStore.getState().project?.length).toBe(90);
  expect(isOutdated(useStore.getState().project, measured)).toBe(false);
  change(withPicture(29));
  expect(useStore.getState().project?.length).toBe(91);
  expect(isOutdated(useStore.getState().project, measured)).toBe(true);
  change(withPicture(28));
  expect(useStore.getState().project?.length).toBe(90);
  expect(isOutdated(useStore.getState().project, measured)).toBe(false);
});

it("keeps a fitted reading in step with the editor when a muted final clip is trimmed and undone", () => {
  const fit = (duration: number) => doc({ duration }, { muted: true }, { durationFrames: "fit" });
  const original = fit(60);
  const measured = soundKey(original, tokens);
  change(original);
  expect(useStore.getState().project?.length).toBe(62);
  expect(isOutdated(useStore.getState().project, measured)).toBe(false);
  change(fit(40));
  expect(useStore.getState().project?.length).toBe(42);
  expect(isOutdated(useStore.getState().project, measured)).toBe(true);
  change(original);
  expect(useStore.getState().project?.length).toBe(62);
  expect(isOutdated(useStore.getState().project, measured)).toBe(false);
});

it("tracks timing, level, mute and file identity, ignoring names and picture edits", () => {
  for (const p of [
    doc({ volume: 1 }),
    doc({ from: 3 }),
    doc({}, { muted: true }),
    doc({}, {}, { fps: 24 }),
    doc({ duration: 52 }),
    doc({ volume: -1 }),
  ]) {
    change(p);
    expect(isOutdated(useStore.getState().project, key)).toBe(true);
  }
  for (const p of [
    doc(),
    doc({ name: "Renamed" }),
    doc({}, { name: "New name" }),
    doc({}, {}, { width: 300 }),
  ]) {
    change(p);
    expect(isOutdated(useStore.getState().project, key)).toBe(false);
  }
  const p = useStore.getState().project;
  if (!p) throw new Error("no project");
  expect(isOutdated({ ...p, waveSources: { s: "new" } }, key)).toBe(true);
  expect(isOutdated({ ...p, load: { ...p.load, project: null } }, key)).toBe(true);
});
