/** The page's side of Save Frame as Picture… (`ui/exporting/save-frame.ts`): what it asks main for,
    the question about a file that is there, and what it says at the end. */
import { beforeEach, expect, it, vi } from "vitest";

const confirm = vi.hoisted(() => vi.fn());
vi.mock("../../src/ui/look/kit/confirm.js", () => ({ confirm }));
const unsaved = vi.hoisted(() => ({ count: 0 }));
vi.mock("../../src/ui/history.js", async (original) => ({
  ...(await original<typeof import("../../src/ui/history.js")>()),
  changesAnsweredInTime: async () => true,
  unsavedCount: () => unsaved.count,
}));

import type { FrameAnswer } from "../../src/shared/frames.js";
import { saveFrameCommand } from "../../src/ui/exporting/save-frame.js";
import { clearOutput, listOutput } from "../../src/ui/output/log.js";
import { useStore } from "../../src/ui/store.js";

const save = vi.fn<(ask: unknown) => Promise<FrameAnswer>>();
const replace = vi.fn<(yes: boolean) => Promise<FrameAnswer>>();
const show = vi.fn();
const command = saveFrameCommand();
const toasts = () => useStore.getState().toasts.map((x) => [x.text, x.tone]);
const done = (failedClips = 0): FrameAnswer => ({ ok: true, id: 3, name: "a.png", failedClips });

beforeEach(() => {
  for (const f of [save, replace, show, confirm]) f.mockReset();
  unsaved.count = 0;
  clearOutput();
  vi.stubGlobal("window", { kinetic: { frames: { save, replace, show } } });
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
  expect(command.unavailable?.()).toBe("Another frame is being saved");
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
    ["export.blocked", "The project has errors. See Live Checks."],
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

it("needs a project with clips", () => {
  useStore.setState({ project: { length: 0 } as never });
  expect(command.unavailable?.()).toBe("No clips to export");
});
