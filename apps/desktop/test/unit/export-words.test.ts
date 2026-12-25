/** The export dialog's words and its command: reasons by code, lengths, and when it can run. */
import { afterEach, expect, it } from "vitest";
import { unavailableReason } from "../../src/ui/commands/registry.js";
import { exportCommand } from "../../src/ui/exporting/export-command.js";
import {
  failureWords,
  problemWords,
  videoBytes,
  videoTime,
} from "../../src/ui/exporting/export-words.js";
import { useStore } from "../../src/ui/store.js";

afterEach(() => useStore.setState({ project: null }));

it("says a missing amount of space in the unit that fits, and one that isn't known without", () => {
  const fix = (missing?: number) => problemWords("export.noSpace", missing).fix;
  expect(fix(320e6)).toBe("Free up 320 MB.");
  expect(fix(1.24e9)).toBe("Free up 1.3 GB.");
  expect(fix()).toBe("Free some space.");
});

it("has words for a code it doesn't know, which point at Output", () => {
  expect(problemWords("export.new")).toEqual({
    what: "The export didn't start.",
    fix: "See why in Output.",
  });
});

it("says of each reason what is true, and what helps", () => {
  const said = (code: string) => {
    const { what, fix } = problemWords(`export.${code}`);
    return `${what} ${fix}`;
  };
  expect(["codeNotSaved", "inUse", "notHere", "cannotCheck"].map(said)).toEqual([
    "A code file isn't saved. Save or close it in the Code Editor.",
    "The project uses this file. Try another name.",
    "Can't save here. Try another name or folder.",
    "Couldn't check the files. See why in Output.",
  ]);
  expect(failureWords("export.cannotWrite").fix).toBe(
    "Close it if it's open, or try another folder.",
  );
});

it("says how long frames last, without rounding to 60 seconds", () => {
  expect(videoTime(120, 30)).toBe("4 s");
  expect(videoTime(299, 30)).toBe("9.97 s");
  expect(videoTime(3750, 30)).toBe("2 min 5 s");
  expect(videoTime(59_999, 1000)).toBe("1 min 0 s");
});

it("can't run in a project without clips, and says so", () => {
  useStore.setState({ project: { length: 0, fps: 30 } as never });
  expect(unavailableReason(exportCommand())).toBe("No clips to export");
  useStore.setState({ project: { length: 1, fps: 30 } as never });
  expect(unavailableReason(exportCommand())).toBeUndefined();
});

it("says a file's size in the unit that fits, never as nothing", () => {
  expect(videoBytes(7_640_000)).toBe("7.6 MB");
  expect(videoBytes(900)).toBe("0.1 MB");
  expect(videoBytes(999_960_000)).toBe("1 GB");
  expect(videoBytes(1.84e9)).toBe("1.8 GB");
});

it("has its own words for an export that had started, and points at Output for the rest", () => {
  const said = (code: string) => {
    const { what, fix } = failureWords(`export.${code}`);
    return `${what} ${fix}`;
  };
  const saving = ["noSpace", "noFolder", "videoOpen", "cannotWrite", "nameTaken"];
  const making = ["noEncoder", "noSoundEncoder", "badSounds", "blocked", "new"];
  expect([...saving, ...making].map(said)).toEqual([
    "The drive has too little space. Free up space, then export again.",
    "The drive or folder is missing. Connect the drive again, or try another folder.",
    "The video being replaced is open in another app or locked. Close it if it's open, or try another name.",
    "Kinetic couldn't save the video. Close it if it's open, or try another folder.",
    "Another file is in the way. Try another name.",
    "The video can't be made at this size. Try a smaller size in even numbers.",
    "This computer can't make the video's sound. Try again, or mute every audio track to export without sound.",
    "The export can't use all of the project's sounds. See why in Output.",
    "The project has errors. See why in Output.",
    "The export stopped. See why in Output.",
  ]);
});

it("sends nobody to Live Checks, which can lack what a fresh read of the project found", () => {
  expect(problemWords("export.blocked")).toEqual({
    what: "The project has errors.",
    fix: "See why in Output.",
  });
});
