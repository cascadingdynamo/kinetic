/** The export dialog's words and its command: reasons by code, lengths, and when it can run. */
import { afterEach, expect, it } from "vitest";
import { unavailableReason } from "../../src/ui/commands/registry.js";
import { exportCommand } from "../../src/ui/exporting/export-command.js";
import { problemWords, videoTime } from "../../src/ui/exporting/export-words.js";
import { useStore } from "../../src/ui/store.js";

afterEach(() => useStore.setState({ project: null }));

it("says a missing amount of space in the unit that fits, and one that isn't known without", () => {
  const fix = (missing?: number) => problemWords("export.noSpace", missing).fix;
  expect(fix(320e6)).toBe("Free up 320 MB.");
  expect(fix(1.24e9)).toBe("Free up 1.3 GB.");
  expect(fix()).toBe("Free up space on that drive.");
});

it("has words for a code it doesn't know, which point at Output", () => {
  expect(problemWords("export.new")).toEqual({
    what: "The export didn't start.",
    fix: "See why in Output.",
  });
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
