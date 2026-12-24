/** The page's side of Save Frame as Picture… and Copy Frame as Picture
    (`ui/exporting/save-frame.ts`): what they ask main for, the question about a file that is there,
    and what they say at the end. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const confirm = vi.hoisted(() => vi.fn());
vi.mock("../../src/ui/look/kit/confirm.js", () => ({ confirm }));
const unsaved = vi.hoisted(() => ({ count: 0 }));
vi.mock("../../src/ui/history.js", async (original) => ({
  ...(await original<typeof import("../../src/ui/history.js")>()),
  unsavedCount: () => unsaved.count,
}));

import type { FrameAnswer, FrameCopied } from "../../src/shared/frames.js";
import { copyFrameCommand, saveFrameCommand } from "../../src/ui/exporting/save-frame.js";
import { ANSWER_WAIT_MS } from "../../src/ui/history.js";
import { clearOutput, listOutput } from "../../src/ui/output/log.js";
import { useStore } from "../../src/ui/store.js";
import { registerUnsavedSource } from "../../src/ui/unsaved-sources.js";
import {
  MAIN_WINDOW,
  runInWindow,
  setWindowScope,
  uiWindowKey,
  windowClosed,
} from "../../src/ui/window-scope.js";

const save = vi.fn<(ask: unknown) => Promise<FrameAnswer>>();
const replace = vi.fn<(yes: boolean) => Promise<FrameAnswer>>();
const show = vi.fn();
const copy = vi.fn<(ask: unknown) => Promise<FrameCopied>>();
const copyCommand = copyFrameCommand();
const command = saveFrameCommand();
const toasts = () => useStore.getState().toasts.map((x) => [x.text, x.tone]);
const done = (failedClips = 0): FrameAnswer => ({ ok: true, id: 3, name: "a.png", failedClips });

beforeEach(() => {
  for (const f of [save, replace, show, copy, confirm]) f.mockReset();
  unsaved.count = 0;
  clearOutput();
  vi.stubGlobal("window", { kinetic: { frames: { save, replace, show, copy } } });
  const { playback } = useStore.getState();
  useStore.setState({
    toasts: [],
    project: { length: 300, fps: 30, sessionId: 7, load: {} } as never,
    playback: { ...playback, frame: 12 },
  });
});

it("saves the frame of the press while playback goes on, once at a time", async () => {
  const answer = Promise.withResolvers<FrameAnswer>();
  save.mockReturnValue(answer.promise);
  const run = command.run();
  useStore.getState().setFrame(50);
  await vi.waitFor(() => expect(save).toHaveBeenCalled());
  expect(save.mock.calls[0]?.[0]).toMatchObject({ sessionId: 7, frame: 12, solo: [] });
  expect(command.unavailable?.()).toBe("Another frame is being saved or copied");
  expect(copyCommand.unavailable?.()).toBe("Another frame is being saved or copied");
  answer.resolve(done());
  await run;
  expect(command.unavailable?.()).toBeUndefined();
  expect(toasts()).toEqual([["Saved a.png", "ok"]]);
});

it("offers to show the picture, and says when it is gone", async () => {
  save.mockResolvedValue(done(2));
  await command.run();
  expect(toasts()).toEqual([["Saved a.png, but 2 clips couldn't be drawn", "warn"]]);
  const [action] = useStore.getState().toasts[0]?.actions ?? [];
  expect(action?.label).toBe("Show in Folder");
  show.mockResolvedValue("gone");
  action?.run();
  await vi.waitFor(() =>
    expect(toasts()).toContainEqual([
      "The picture was moved, changed or deleted. Save the frame again.",
      "bad",
    ]),
  );
  expect(show).toHaveBeenCalledWith(3);
});

it("keeps one toast: main shows the picture saved last only", async () => {
  save.mockResolvedValueOnce(done()).mockResolvedValueOnce({ ...done(), name: "b.png" } as never);
  await command.run();
  await command.run();
  expect(toasts()).toEqual([["Saved b.png", "ok"]]);
});

it("asks before it replaces a file, as often as main says so; a no says nothing", async () => {
  const exists: FrameAnswer = { ok: false, exists: true, name: "a.png" };
  save.mockResolvedValue(exists);
  replace.mockResolvedValueOnce(exists).mockResolvedValueOnce({ ok: false, canceled: true });
  confirm.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  await command.run();
  expect(confirm.mock.calls[0]?.[0]).toMatchObject({ title: "Replace a.png?" });
  expect(replace.mock.calls).toEqual([[true], [false]]);
  expect(toasts()).toEqual([]);
});

it("names the cause and a way out; main's words go to Output", async () => {
  for (const [code, words] of [
    ["export.noSpace", "Not enough space. Free some space."],
    ["export.cannotWrite", "Can't write to this folder. Choose another."],
    ["export.noFolder", "The folder isn't there. Choose another folder."],
    ["export.blocked", "The project has errors. See why in Output."],
    ["export.nameTooLong", "This name is too long. Try a shorter one."],
    ["export.failed", "The frame wasn't saved. See why in Output."],
  ] as const) {
    save.mockResolvedValueOnce({ ok: false, problem: { code, message: `because ${code}` } });
    await command.run();
    expect(toasts().at(-1)).toEqual([words, "bad"]);
    expect(listOutput().at(-1)?.text).toBe(`because ${code}`);
  }
});

it("doesn't save a picture that would lack changes that aren't saved", async () => {
  unsaved.count = 1;
  await command.run();
  expect(save).not.toHaveBeenCalled();
  expect(toasts()).toEqual([["The project isn't saved yet. Try again soon.", "bad"]]);
});

describe("with a file open in the Code Editor", () => {
  const savedForVideo = vi.fn<() => Promise<boolean>>();
  const none = () => () => {};
  let off = () => {};
  beforeEach(() => {
    savedForVideo.mockReset();
    off = registerUnsavedSource({
      files: () => ["components/Title.ts"],
      savedForVideo,
      subscribe: none,
      discard: none,
    });
  });
  afterEach(() => {
    off();
    vi.useRealTimers();
  });
  const pictures = () => save.mock.calls.length + copy.mock.calls.length;

  it("saves the typing first, and makes no picture of the older code when that is refused", async () => {
    savedForVideo.mockResolvedValue(false);
    for (const { run } of [command, copyCommand]) {
      await run();
      expect(toasts().at(-1)).toEqual([
        "A code file isn't saved. Save or close it in the Code Editor.",
        "bad",
      ]);
      expect(listOutput().at(-1)?.text).toBe(
        "A code file has changes that aren't saved, so no video or picture was made",
      );
    }
    expect(pictures()).toBe(0);
    savedForVideo.mockResolvedValue(true);
    save.mockResolvedValue(done());
    await command.run();
    expect(toasts().at(-1)).toEqual(["Saved a.png", "ok"]);
  });

  it("makes no picture when that save throws, and can run again", async () => {
    savedForVideo.mockRejectedValue(new Error("the disk is gone"));
    for (const [{ run, unavailable }, words] of [
      [command, "The frame wasn't saved. See why in Output."],
      [copyCommand, "Couldn't copy the frame. See why in Output."],
    ] as const) {
      await run();
      expect(toasts().at(-1)).toEqual([words, "bad"]);
      expect(listOutput().at(-1)?.text).toContain("the disk is gone");
      expect(unavailable?.()).toBeUndefined();
    }
    expect(pictures()).toBe(0);
  });

  it("makes no picture when that save takes too long, and can run again", async () => {
    vi.useFakeTimers();
    savedForVideo.mockReturnValue(new Promise(() => {}));
    for (const { run, unavailable } of [command, copyCommand]) {
      useStore.setState({ toasts: [] });
      const ran = run();
      await vi.advanceTimersByTimeAsync(ANSWER_WAIT_MS - 1);
      expect(unavailable?.()).toBe("Another frame is being saved or copied");
      expect(toasts()).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      await ran;
      expect(toasts()).toEqual([["The project isn't saved yet. Try again soon.", "bad"]]);
      expect(unavailable?.()).toBeUndefined();
    }
    expect(pictures()).toBe(0);
  });
});

describe("run from another window", () => {
  const EDITOR = "code-editor";
  let open = true;
  let off = () => {};
  beforeEach(() => {
    open = true;
    // the main window has the focus by the time there is something to say
    off = setWindowScope({
      current: () => MAIN_WINDOW,
      kindOf: (k) => k,
      documentOf: () => undefined,
      drawsUi: (k) => k === EDITOR && open,
      focus: () => {},
    });
  });
  afterEach(() => off());
  const inEditor = ({ run }: { run(): unknown }) => runInWindow(EDITOR, run);
  const said = () => useStore.getState().toasts.map((x) => [x.text, x.in]);

  it("says there how it ended, and asks there", async () => {
    copy.mockResolvedValueOnce({ ok: true, failedClips: 0 });
    await inEditor(copyCommand);
    copy.mockResolvedValueOnce({ ok: true, failedClips: 1 });
    await inEditor(copyCommand);
    expect(said()).toEqual([["Frame copied, but 1 clip couldn't be drawn", EDITOR]]);
    copy.mockRejectedValueOnce(new Error("no answer"));
    await inEditor(copyCommand);
    expect(said().at(-1)).toEqual(["Couldn't copy the frame. See why in Output.", EDITOR]);

    const asked: string[] = [];
    confirm.mockImplementation(async () => asked.push(uiWindowKey()) > 0);
    save.mockResolvedValue({ ok: false, exists: true, name: "a.png" });
    replace.mockResolvedValueOnce(done());
    await inEditor(command);
    expect(asked).toEqual([EDITOR]);
    expect(said().at(-1)).toEqual(["Saved a.png", EDITOR]);
    show.mockResolvedValue("gone");
    const action = useStore.getState().toasts.at(-1)?.actions?.[0];
    runInWindow(EDITOR, () => action?.run());
    await vi.waitFor(() => expect(said().at(-1)?.[0]).toMatch(/^The picture was moved/));
    expect(said().at(-1)?.[1]).toBe(EDITOR);
    replace.mockResolvedValueOnce(done(2));
    await inEditor(command);
    expect(said().at(-1)).toEqual(["Saved a.png, but 2 clips couldn't be drawn", EDITOR]);
    unsaved.count = 1;
    await inEditor(command);
    expect(said().at(-1)).toEqual(["The project isn't saved yet. Try again soon.", EDITOR]);
  });

  it("says and asks in the main window when that one closed meanwhile", async () => {
    const asked: string[] = [];
    confirm.mockImplementation(async () => asked.push(uiWindowKey()) > 0);
    const answer = Promise.withResolvers<FrameAnswer>();
    save.mockReturnValue(answer.promise);
    replace.mockResolvedValueOnce(done());
    const ran = inEditor(command);
    await vi.waitFor(() => expect(save).toHaveBeenCalled());
    open = false;
    windowClosed(EDITOR);
    answer.resolve({ ok: false, exists: true, name: "a.png" });
    await ran;
    expect(asked).toEqual([MAIN_WINDOW]);
    expect(said()).toEqual([["Saved a.png", MAIN_WINDOW]]);
  });
});

it("needs a project with clips", () => {
  useStore.setState({ project: { length: 0 } as never });
  expect(command.unavailable?.()).toBe("No clips to export");
  expect(copyCommand.unavailable?.()).toBe("No clips to export");
});

it("copies the frame of the press, and says so in one toast", async () => {
  copy.mockResolvedValueOnce({ ok: true, failedClips: 0 });
  await copyCommand.run();
  expect(copy).toHaveBeenCalledWith({ sessionId: 7, frame: 12, solo: [] });
  expect(toasts()).toEqual([["Frame copied", "ok"]]);
  copy.mockResolvedValueOnce({ ok: true, failedClips: 1 });
  await copyCommand.run();
  expect(toasts()).toEqual([["Frame copied, but 1 clip couldn't be drawn", "warn"]]);
  expect(save).not.toHaveBeenCalled();
});

it("says why the frame wasn't copied", async () => {
  const problem = { code: "export.failed", message: "The clipboard is in use" };
  copy.mockResolvedValueOnce({ ok: false, problem });
  await copyCommand.run();
  expect(toasts()).toEqual([["Couldn't copy the frame. See why in Output.", "bad"]]);
  expect(listOutput().at(-1)).toMatchObject({ source: "Copy Frame", text: problem.message });
  unsaved.count = 1;
  await copyCommand.run();
  expect(copy).toHaveBeenCalledOnce();
  expect(toasts().at(-1)).toEqual(["The project isn't saved yet. Try again soon.", "bad"]);
});
