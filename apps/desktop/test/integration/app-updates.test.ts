/**
 * Newer releases (#27): Check for Updates says what main's check found, and a verified newer
 * release shows the status bar's badge, which moves nothing and opens no page in tests. The
 * check's answer is given (`updateCheck`): nothing asks GitHub.
 */
import { afterEach, expect, it } from "vitest";
import { type AppHarness, launchApp } from "./app-harness.js";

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

let app: AppHarness | undefined;
afterEach(async () => {
  await app?.quit("cleanup");
  app = undefined;
});

async function start(updateCheck: unknown): Promise<AppHarness> {
  app = await launchApp({ size: SIZE, updateCheck });
  return app;
}

const toasts = (a: AppHarness) =>
  a.ui("document.querySelector('.k-toasts')?.textContent ?? ''") as Promise<string>;
const checkNow = (a: AppHarness) =>
  a.ui("window.__kineticTest.api.runCommand('app.checkUpdates').then(() => 0)");
/** Where every status bar item is, the badge's own slot and empty ones left out. */
const layout = (a: AppHarness) =>
  a.ui(`[...document.querySelectorAll('.k-statusbar-left > *, .k-statusbar-right > *')]
    .filter((el) => el.dataset.statusSlot !== 'updates.notice')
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
  // the click checks again and would open the release page (not in tests): nothing to say
  await a.ui(`document.querySelector('${BADGE} button').click(), 0`);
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
