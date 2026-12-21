import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createUpdateChecks } from "../../src/main/update-checks.js";
import * as offer from "../../src/main/update-offer.js";
import type { UpdateTiming } from "../../src/shared/state-schema.js";
import type { CheckResult } from "../../src/shared/update-notice.js";

const installed = { os: "windows", install: "installer", arch: "x64", version: "0.9.9" } as const;
const now = Date.UTC(2026, 11, 18);
const hour = 60 * 60 * 1000;
const day = 24 * hour;
const verified = {
  kind: "verified",
  tag: "v0.10.0",
  commit: "a".repeat(40),
  name: "Kinetic-0.10.0-windows-x64-setup.exe",
  bytes: 100,
  sha256: "b".repeat(64),
  platform: "win32",
  arch: "x64",
  url: "https://example.org/setup.exe",
} as const;
const notice = { version: "0.10.0", bytes: verified.bytes };
const failed = { kind: "unavailable" } as const;

function editor(change: { automatic?: boolean; timing?: UpdateTiming | undefined } = {}) {
  const look = vi.fn<ReturnType<typeof offer.createUpdateCheck>>().mockResolvedValue(verified);
  vi.spyOn(offer, "createUpdateCheck").mockReturnValue(look);
  const save = vi.fn(async (_timing: UpdateTiming) => {});
  const publish = vi.fn();
  const onOff = vi.fn();
  const timing = { nextAt: 0, retryAt: 0 };
  const options = { automatic: true, timing, save, publish, onOff, ...change };
  return {
    options,
    look,
    save,
    publish,
    onOff,
    start: () => createUpdateChecks(installed, options),
  };
}

/** A check that answers when told, or as cancelled once aborted, as the real one does. */
function slowLook(look: ReturnType<typeof editor>["look"]) {
  const { promise, resolve } = Promise.withResolvers<CheckResult>();
  look.mockImplementationOnce((signal) => {
    signal?.addEventListener("abort", () => resolve({ kind: "cancelled" }));
    return promise;
  });
  return resolve;
}

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("checks at the start, then once a day, across restarts", async () => {
  const { options, look, save, publish, start } = editor();
  const first = start();
  await pass(0);
  expect(look).toHaveBeenCalledOnce();
  expect(publish.mock.calls).toEqual([[notice]]);
  expect(save.mock.calls).toEqual([
    [{ nextAt: now + hour, retryAt: 0 }], // before the request
    [{ nextAt: now + day, retryAt: 0 }],
  ]);
  first.stop();
  expect(vi.getTimerCount()).toBe(0);
  const second = createUpdateChecks(installed, {
    ...options,
    timing: { nextAt: now + day, retryAt: 0 },
  });
  await pass(day - 1);
  expect(look).toHaveBeenCalledOnce();
  await pass(1);
  expect(look).toHaveBeenCalledTimes(2);
  await pass(day);
  expect(look).toHaveBeenCalledTimes(3);
  second.stop();
});

it("waits for the saved time before it asks", async () => {
  const { look, save, start } = editor();
  const disk = Promise.withResolvers<void>();
  save.mockReturnValueOnce(disk.promise);
  const checks = start();
  await pass(5000);
  expect(look).not.toHaveBeenCalled();
  disk.resolve();
  await pass(0);
  expect(look).toHaveBeenCalledOnce();
  checks.stop();
});

it("tries again after 1, 2, 4, then every 8 hours while checks fail, and daily after one works", async () => {
  const { look, publish, start } = editor();
  look.mockResolvedValue(failed);
  const checks = start();
  await pass(0);
  let count = 1;
  for (const wait of [1, 2, 4, 8, 8]) {
    await pass(wait * hour - 1);
    expect(look).toHaveBeenCalledTimes(count);
    await pass(1);
    expect(look).toHaveBeenCalledTimes(++count);
  }
  expect(publish).not.toHaveBeenCalled();
  look.mockResolvedValue(verified);
  await pass(8 * hour);
  expect(publish).toHaveBeenLastCalledWith(notice);
  await pass(day - 1);
  expect(look).toHaveBeenCalledTimes(count + 1);
  look.mockResolvedValueOnce(failed);
  await pass(1);
  expect(look).toHaveBeenCalledTimes(count + 2);
  // a failure says nothing about the offer, and the waits start over
  expect(publish).toHaveBeenLastCalledWith(notice);
  await pass(hour);
  expect(look).toHaveBeenCalledTimes(count + 3);
  checks.stop();
});

it("goes on after a save that failed, without asking until one works", async () => {
  const { look, save, start } = editor();
  save.mockRejectedValueOnce(new Error("disk"));
  const checks = start();
  await pass(hour - 1);
  expect(look).not.toHaveBeenCalled();
  await pass(1);
  expect(look).toHaveBeenCalledOnce();
  checks.stop();
});

it("waits at most a day for a time saved while the clock was ahead", async () => {
  const ahead = now + 400 * day;
  const { look, start } = editor({ timing: { nextAt: ahead, retryAt: ahead } });
  const checks = start();
  await pass(day - 1);
  expect(look).not.toHaveBeenCalled();
  await pass(1);
  expect(look).toHaveBeenCalledOnce();
  checks.stop();
});

it("follows a clock set back while the app is open", async () => {
  const { look, start } = editor();
  const checks = start();
  await pass(0);
  vi.setSystemTime(now - 400 * day);
  await pass(day + hour);
  expect(look).toHaveBeenCalledTimes(2);
  checks.stop();
});

it("keeps GitHub's wait for both kinds of check, across a restart", async () => {
  const { options, look, save, start } = editor();
  const limited = { kind: "rate-limited", retryAt: now + 3 * hour } as const;
  look.mockResolvedValueOnce(limited);
  const first = start();
  await pass(0);
  const timing = { nextAt: limited.retryAt, retryAt: limited.retryAt };
  expect(save).toHaveBeenLastCalledWith(timing);
  first.stop();
  const second = createUpdateChecks(installed, { ...options, timing });
  expect(await second.check()).toEqual(limited);
  await pass(3 * hour - 1);
  expect(look).toHaveBeenCalledOnce();
  await pass(1);
  expect(look).toHaveBeenCalledTimes(2);
  second.stop();
});

it("Off ends an automatic check and clears the badge; Notify starts again", async () => {
  const { look, publish, start } = editor();
  slowLook(look);
  const checks = start();
  await pass(0);
  checks.setAutomatic(false);
  expect(look.mock.calls[0]?.[0]?.aborted).toBe(true);
  expect(publish.mock.calls).toEqual([[undefined]]);
  await pass(2 * day);
  expect(look).toHaveBeenCalledOnce();
  checks.setAutomatic(true);
  await pass(0);
  expect(look).toHaveBeenCalledTimes(2);
  expect(publish).toHaveBeenLastCalledWith(notice);
  checks.stop();
});

it.each(["started by hand", "joined by hand"])("Off leaves a check %s alone", async (how) => {
  const { look, publish, start } = editor(
    how === "started by hand" ? { timing: { nextAt: now + hour, retryAt: 0 } } : {},
  );
  const answer = slowLook(look);
  const checks = start();
  await pass(0);
  const manual = checks.check();
  await pass(0);
  checks.setAutomatic(false);
  answer(verified);
  expect(await manual).toEqual(verified);
  expect(look).toHaveBeenCalledOnce();
  expect(publish).toHaveBeenLastCalledWith(notice);
  checks.stop();
});

it("runs a manual check after the automatic one that Off ended", async () => {
  const { look, start } = editor();
  slowLook(look);
  const checks = start();
  await pass(0);
  checks.setAutomatic(false);
  expect(await checks.check()).toEqual(verified);
  expect(look).toHaveBeenCalledTimes(2);
  checks.stop();
});

it("Off ends a download once, not at each change of another setting", () => {
  const { onOff, start } = editor();
  const checks = start();
  checks.setAutomatic(true);
  expect(onOff).not.toHaveBeenCalled();
  checks.setAutomatic(false);
  checks.setAutomatic(false);
  expect(onOff).toHaveBeenCalledOnce();
  checks.stop();
});

it("Off while the time is being saved asks nothing", async () => {
  const { look, save, start } = editor();
  const disk = Promise.withResolvers<void>();
  save.mockReturnValueOnce(disk.promise);
  const checks = start();
  checks.setAutomatic(false);
  disk.resolve();
  await pass(day);
  expect(look).not.toHaveBeenCalled();
  checks.stop();
});

it("a manual check isn't held up by a slow save and counts as today's check", async () => {
  const { look, save, start } = editor();
  const disk = Promise.withResolvers<void>();
  save.mockReturnValueOnce(disk.promise);
  const checks = start();
  expect(await checks.check()).toEqual(verified);
  disk.resolve();
  await pass(day - 1);
  expect(look).toHaveBeenCalledOnce();
  await pass(1);
  expect(look).toHaveBeenCalledTimes(2);
  checks.stop();
});

it("a newest release that is no longer newer clears the badge", async () => {
  const { look, publish, start } = editor({ automatic: false });
  const checks = start();
  await checks.check();
  look.mockResolvedValueOnce({ kind: "current" });
  await checks.check();
  expect(publish.mock.calls).toEqual([[notice], [undefined]]);
  checks.stop();
});

it("without a clean read only a manual check runs, and nothing is saved", async () => {
  const { look, save, start } = editor({ timing: undefined });
  const checks = start();
  checks.setAutomatic(false);
  checks.setAutomatic(true);
  await pass(2 * day);
  expect(look).not.toHaveBeenCalled();
  expect(await checks.check()).toEqual(verified);
  await pass(2 * day);
  expect(look).toHaveBeenCalledOnce();
  expect(save).not.toHaveBeenCalled();
  checks.stop();
});

it("a development build never checks by itself", async () => {
  const { options, look, save } = editor();
  const checks = createUpdateChecks({ ...installed, install: "dev" }, options);
  await pass(2 * day);
  expect(look).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
  checks.stop();
});

it("stop ends the check that runs, and nothing starts after it", async () => {
  const { look, publish, start } = editor();
  slowLook(look);
  const checks = start();
  await pass(0);
  const joined = checks.check();
  checks.stop();
  expect(await joined).toEqual({ kind: "cancelled" });
  expect(await checks.check()).toEqual({ kind: "cancelled" });
  checks.setAutomatic(false);
  await pass(2 * day);
  expect(look).toHaveBeenCalledOnce();
  expect(publish).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it("uses a check it is given in place of GitHub's (the integration tests' seam)", async () => {
  const { options, look } = editor();
  const given = vi.fn(async () => ({ kind: "current" }) as const);
  const checks = createUpdateChecks(installed, { ...options, automatic: false, look: given });
  expect(await checks.check()).toEqual({ kind: "current" });
  expect(given).toHaveBeenCalledOnce();
  expect(look).not.toHaveBeenCalled();
  checks.stop();
});
