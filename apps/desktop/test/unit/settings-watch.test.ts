/** The watch that shows another process's settings in the open app (#104), on a fake watch. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { watchSettings } from "../../src/main/settings-watch.js";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("refreshes once per burst of changes to the two files, and not after the stop", () => {
  const refresh = vi.fn();
  let changed: (name: string | null) => void = () => {};
  const close = vi.fn();
  const stop = watchSettings("/profile", refresh, (_path, _recursive, onChange) => {
    changed = onChange;
    return { close, onError: () => {} };
  });
  // what changed between the app's read and the watch
  expect(refresh).toHaveBeenCalledTimes(1);
  refresh.mockClear();
  changed("state.json");
  vi.runAllTimers();
  expect(refresh).not.toHaveBeenCalled();
  for (const name of ["settings.json", "machine.json", null]) changed(name);
  vi.runAllTimers();
  expect(refresh).toHaveBeenCalledTimes(1);
  changed("settings.json");
  stop();
  vi.runAllTimers();
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(close).toHaveBeenCalled();
});

it("a watch that fails later is closed", () => {
  const close = vi.fn();
  let fail: (e: Error) => void = () => {};
  watchSettings("/profile", vi.fn(), () => ({
    close,
    onError: (cb) => {
      fail = cb as typeof fail;
    },
  }));
  expect(close).not.toHaveBeenCalled();
  fail(new Error("EPERM"));
  expect(close).toHaveBeenCalledTimes(1);
});

it("a system that refuses the watch costs only the live update", () => {
  const stop = watchSettings("/profile", vi.fn(), () => {
    throw new Error("ENOSPC");
  });
  expect(stop).not.toThrow();
});
