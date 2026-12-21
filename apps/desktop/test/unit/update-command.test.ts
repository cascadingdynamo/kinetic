/** Check for Updates and the badge's click, page side (#27): main checks, the page only says. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CheckResult } from "../../src/shared/update-notice.js";
import { registerDefaultCommands } from "../../src/ui/commands/defaults.js";
import { getCommands, runCommand } from "../../src/ui/commands/registry.js";
import { useStore } from "../../src/ui/store.js";
import { downloadUpdate, openUpdatePage } from "../../src/ui/updates/update-status.js";

const verified: CheckResult = {
  kind: "verified",
  tag: "v0.60.0",
  commit: "",
  name: "",
  bytes: 1,
  sha256: "",
  platform: "",
  arch: "x64",
  url: "",
};

let answer: CheckResult;
const check = vi.fn(async () => answer);
const open = vi.fn(async () => answer);
const download = vi.fn(async (): Promise<CheckResult | undefined> => undefined);
const toasts = () => useStore.getState().toasts.map((t) => String(t.text));

beforeEach(() => {
  vi.stubGlobal("window", { kinetic: { updates: { check, open, download } } });
  useStore.setState({ toasts: [] });
  check.mockClear();
  open.mockClear();
});
afterEach(() => vi.unstubAllGlobals());

it("Check for Updates is in the Kinetic menu, needs no project, and says what it found", async () => {
  const off = registerDefaultCommands();
  try {
    const command = getCommands().find((c) => c.id === "app.checkUpdates");
    expect(command?.category).toBe("Settings");
    expect(command?.needsProject).toBeFalsy();
    answer = verified;
    await runCommand("app.checkUpdates");
    answer = { kind: "current" };
    await runCommand("app.checkUpdates");
    answer = { kind: "cancelled" };
    await runCommand("app.checkUpdates");
    expect(check).toHaveBeenCalledTimes(3);
    expect(open).not.toHaveBeenCalled();
    expect(toasts()).toEqual([
      "Verified release 0.60.0 is available",
      "No newer verified release found",
    ]);
  } finally {
    off();
  }
});

it("Release Notes opens the release page, and says why when there is none to open", async () => {
  answer = verified;
  await openUpdatePage();
  expect(toasts()).toEqual([]);
  answer = { kind: "unavailable" };
  await openUpdatePage();
  expect(open).toHaveBeenCalledTimes(2);
  expect(toasts()).toEqual(["Couldn't check for updates; try again later"]);
});

it("Download says the check's answer only when that is why nothing is downloaded", async () => {
  await downloadUpdate();
  expect(toasts()).toEqual([]);
  download.mockResolvedValueOnce({ kind: "unavailable" });
  await downloadUpdate();
  download.mockResolvedValueOnce({ ...verified, tag: "v0.61.0" });
  await downloadUpdate();
  expect(toasts()).toEqual([
    "Couldn't check for updates; try again later",
    "Verified release 0.61.0 is available",
  ]);
});
