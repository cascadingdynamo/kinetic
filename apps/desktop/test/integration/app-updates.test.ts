/**
 * Newer releases (#27): Check for Updates says what main's check found, and a verified newer
 * release shows the status bar's badge, which moves nothing. The badge opens Settings, where the
 * release is downloaded. The check's answer and the file are given (`updateCheck`, `updateFile`):
 * nothing asks GitHub, and no page or file manager opens.
 */
import { hash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { type AppHarness, launchApp } from "./app-harness.js";
import { realExtraWindows } from "./extra-windows.js";
import { settingsWindow } from "./settings-window.js";

const SIZE: [number, number] = [1280, 800];
const BADGE = '[data-status="update"]';
const WORDS = "Verified release 0.99.0 is available";
const verified = {
  kind: "verified",
  tag: "v0.99.0",
  commit: "a".repeat(40),
  name: "Kinetic-0.99.0-linux-x86_64.AppImage",
  bytes: 1,
  sha256: "b".repeat(64),
  platform: "linux",
  arch: "x64",
  url: "https://github.com/cascadingdynamo/kinetic/releases/download/v0.99.0/Kinetic-0.99.0-linux-x86_64.AppImage",
};

const BYTES = Buffer.alloc(300_000, "kinetic");

let app: AppHarness | undefined;
let dir: string | undefined;
afterEach(async () => {
  await app?.quit("cleanup");
  app = undefined;
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

async function start(updateCheck: unknown, updateFile?: string): Promise<AppHarness> {
  app = await launchApp({ size: SIZE, updateCheck, ...(updateFile ? { updateFile } : {}) });
  return app;
}

const toasts = (a: AppHarness) =>
  a.ui("document.querySelector('.k-toasts')?.textContent ?? ''") as Promise<string>;
const checkNow = (a: AppHarness) =>
  a.ui("window.__kineticTest.api.runCommand('app.checkUpdates').then(() => 0)");
/** Where every status bar item is, empty ones left out (the badge keeps its slot when empty). */
const layout = (a: AppHarness) =>
  a.ui(`[...document.querySelectorAll('.k-statusbar-left > *, .k-statusbar-right > *')]
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width > 0)
    .map((r) => [r.left, r.width, r.top])`);

it("Check for Updates shows a verified newer release as a badge that moves nothing", async () => {
  const a = await start(verified);
  expect(await a.ui(`!!document.querySelector('${BADGE} button')`)).toBe(false);
  const before = await layout(a);
  await checkNow(a);
  await a.waitFor(
    `(document.querySelector('.k-toasts')?.textContent ?? '').includes(${JSON.stringify(WORDS)})`,
    {
      label: "the check's answer",
    },
  );
  await a.waitFor(`!!document.querySelector('${BADGE} button')`, { label: "the badge" });
  expect(await a.ui(`document.querySelector('${BADGE} button').getAttribute('aria-label')`)).toBe(
    WORDS,
  );
  expect(await a.ui(`!!document.querySelector('${BADGE} [data-badge="update"]')`)).toBe(true);
  expect(await layout(a)).toEqual(before);
  // checks again and would open the release page (not in tests): nothing to say
  expect(await a.ui("window.kinetic.updates.open().then((r) => r.kind)")).toBe("verified");
  expect(await toasts(a)).not.toContain("Couldn't check");
  expect(await a.ui(`!!document.querySelector('${BADGE} button')`)).toBe(true);
});

it("says when no newer verified release was found, and shows no badge", async () => {
  const a = await start({ kind: "current" });
  await checkNow(a);
  await a.waitFor(
    "(document.querySelector('.k-toasts')?.textContent ?? '').includes('No newer verified release found')",
    { label: "the check's answer" },
  );
  expect(await a.ui(`!!document.querySelector('${BADGE} button')`)).toBe(false);
});

it.skipIf(!realExtraWindows())(
  "the badge opens Settings, where the release is downloaded, verified and kept",
  async () => {
    dir = mkdtempSync(join(tmpdir(), "kinetic-update-file-"));
    const served = join(dir, "served");
    writeFileSync(served, "not the release");
    const a = await start(
      { ...verified, bytes: BYTES.length, sha256: hash("sha256", BYTES) },
      served,
    );
    const saved = join(a.userDataDir, "downloads", verified.name);
    const state = (kind: string) => `!!document.querySelector('${BADGE}[data-state="${kind}"]')`;
    await checkNow(a);
    await a.waitFor(state("offer"), { label: "the badge" });
    const before = await layout(a);
    await a.ui(`document.querySelector('${BADGE} button').click(), 0`);
    const s = await settingsWindow(a);
    const step = "document.querySelector('[data-update] button')";
    await s.waitFor(`${step}?.textContent === 'Download'`, { label: "the row" });
    // the first file isn't the release's: nothing is kept
    await s.ui(`${step}.focus(), ${step}.click(), 0`);
    await s.waitFor(`${step}?.textContent === 'Try Again'`, { label: "the failure" });
    // seen in its row, so the badge only offers the release again
    await a.waitFor(state("offer"), { label: "the badge leaves the failure to the row" });
    expect(existsSync(saved)).toBe(false);
    writeFileSync(served, BYTES);
    await s.ui(`${step}.click(), 0`);
    await s.waitFor(`${step}?.textContent === 'Show in Folder'`, { label: "the file" });
    await a.waitFor(state("done"), { label: "the badge says so" });
    expect(readFileSync(saved).equals(BYTES)).toBe(true);
    // one button through it all: it kept the focus, and the status bar never moved
    expect(await s.ui(`document.activeElement === ${step}`)).toBe(true);
    expect(await layout(a)).toEqual(before);
  },
);
