/** Measure a generated WAV in the real, muted app, then use the reading beside the Timeline. */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { beats } from "../helpers/beats.js";
import { INTEGRATION_TIMEOUT_MS, slowWritesMs } from "../helpers/test-timeouts.js";
import { clickOn, OPEN_WAIT_MS, press } from "./app-harness.js";
import { timelineProject } from "./timeline-project.js";
import { STORE, TL, timelineWindows } from "./timeline-window.js";

const { project, openTimeline } = timelineWindows();
const panel = '[data-panel-body="sound"]';
const q = (s: string) => `document.querySelector('${panel} ${s}')`;
const wait = {
  timeoutMs: OPEN_WAIT_MS + slowWritesMs(2, Number(process.env.KINETIC_SLOW_IO || 0)),
};
const track = (kind: string) => `${TL} [data-track="voice"] [data-toggle="${kind}"]`;
const shotDir = process.env.KINETIC_SHOTS_DIR;

it("measures on request, visits frames, marks stale and names a sound that goes missing", {
  timeout: INTEGRATION_TIMEOUT_MS + wait.timeoutMs,
}, async () => {
  const dir = project({
    ...timelineProject([
      {
        id: "voice",
        kind: "audio",
        name: "Voice",
        clips: [{ id: "one", asset: "tone", from: 30, duration: 60, volume: 2 }],
      },
    ]),
    assets: [{ id: "tone", type: "audio", path: "assets/check.wav" }],
  });
  mkdirSync(join(dir, "assets"), { recursive: true });
  const wav = join(dir, "assets/check.wav");
  writeFileSync(wav, beats(2, 44_100, 2, 0.2).file);
  const a = await openTimeline(dir);
  const run = (id: string) => a.ui(`window.__kineticTest.api.runCommand("${id}").then(() => 0)`);
  const start = q('[data-command="sound.measure"]');
  const stale = q('[data-badge="outdated"]');
  const clipped = q('[data-sound-list="clipped"] button');
  const silent = q('[data-sound-list="silent"] button');
  const peak = q("button.sound-peak");
  const geometry = () =>
    a.ui(`[...document.querySelectorAll('${panel} .sound-bar, ${panel} .sound-level')]
    .map(b => { const { x, y, width, height } = b.getBoundingClientRect(); return [x, y, width, height] })`);
  const frame = `${STORE}.playback.frame`;
  expect(await a.ui(`!!document.querySelector('${panel}')`)).toBe(false);
  await run("window.show.sound");
  await a.waitFor(`!!${start}`);
  expect(await a.ui(`${STORE}.sound`)).toBeNull();
  await a.ui(`(${start}.focus(), 0)`);
  press(a, "Tab", ["shift"]);
  await a.waitFor(`document.activeElement !== ${start}`);
  press(a, "Tab");
  await a.waitFor(`document.activeElement === ${start}`);
  const before = await geometry();
  press(a, "Space");
  await a.waitFor(`${STORE}.sound?.status === "done"`, wait);
  expect(await a.ui(`${STORE}.sound.answer`)).toMatchObject({
    check: { frames: 90, sound: { clipped: { count: 2 } } },
  });
  await a.waitFor(`!!${clipped}`, wait);
  expect(await a.ui(`document.activeElement === ${start}`)).toBe(true);
  expect(
    await a.ui(`(() => {
    const label = ${q(".sound-label")}.getBoundingClientRect();
    return [...document.querySelectorAll('[role="tooltip"]')].some((tip) => {
      const b = tip.getBoundingClientRect();
      return b.left < label.right && b.right > label.left && b.top < label.bottom && b.bottom > label.top;
    });
  })()`),
  ).toBe(false);
  expect(await geometry()).toEqual(before);
  expect(await a.ui(`${q('[data-badge="clipped"]')}.classList.contains("k-badge--warn")`)).toBe(
    true,
  );
  expect(await a.ui(`${q('[data-badge="silent"]')}.classList.contains("k-badge--dim")`)).toBe(true);
  expect(await a.ui(`${q(".sound-scroll")}.textContent`)).toContain("Warning");
  expect(await a.ui(`!!${stale}`)).toBe(false);
  const announcements = (s: string) =>
    `[...document.querySelectorAll('${panel} [role="status"]')].filter(el => el.textContent.includes("${s}")).length`;
  await a.waitFor(`${announcements("Sound measured. Warning, 2 clipped stretches")} === 1`);
  if (shotDir) writeFileSync(join(shotDir, "sound.png"), await a.capture());

  // Stop during preparation, before even a very short mix can finish.
  await a.ui(`(async () => {
    const started = window.__kineticTest.api.runCommand("sound.measure");
    await window.__kineticTest.api.runCommand("sound.cancel");
    await started;
    return 0;
  })()`);
  await a.waitFor(`${announcements("Measurement canceled")} === 1`);
  expect(await a.ui(`${STORE}.sound.status`)).toBe("canceled");
  expect(await a.ui(`document.activeElement === ${start} && !!${clipped}`)).toBe(true);
  expect(await geometry()).toEqual(before);
  for (const [button, target] of [
    [clipped, 30],
    [silent, 0],
    [peak, `${STORE}.sound.answer.check.sound.true_peak.frame`],
  ]) {
    await a.ui(`(${button}.focus(), 0)`);
    press(a, "Space");
    await a.waitFor(`${frame} === ${target}`);
    expect(await a.ui(`${STORE}.playback.playing`)).toBe(false);
  }

  await a.ui(`(${clipped}.focus(), 0)`);
  press(a, "ArrowDown");
  await a.waitFor(
    `document.activeElement === ${q('[data-sound-list="clipped"] li:nth-child(2) button')}`,
  );
  press(a, "Space");
  await a.waitFor(`${frame} === 60`);

  await clickOn(a, track("solo"));
  await a.waitFor(
    `document.querySelector('${track("solo")}').getAttribute("aria-pressed") === "true"`,
    wait,
  );
  expect(await a.ui(`!!${stale}`)).toBe(false);
  await clickOn(a, track("mute"));
  await a.waitFor(`!!${stale}`, wait);
  expect(await geometry()).toEqual(before);
  if (shotDir) writeFileSync(join(shotDir, "sound-stale.png"), await a.capture());
  await run("app.undo");
  await a.waitFor(`!${stale} && !!${clipped}`, wait);
  expect(await a.ui(`${STORE}.project.length`)).toBe(90);

  // A narrower dock keeps the button and every readout inside it.
  await a.ui(`(document.querySelector('${panel}').style.width = "200px", 0)`);
  expect(
    await a.ui(
      `[...document.querySelectorAll('${panel} .sound-bar, ${panel} .sound-scroll, ${panel} .sound-label, ${panel} .sound-value, ${panel} .sound-time')].every(b => b.scrollWidth <= b.clientWidth)`,
    ),
  ).toBe(true);
  if (shotDir) writeFileSync(join(shotDir, "sound-narrow.png"), await a.capture());
  await a.ui(`(document.querySelector('${panel}').style.width = "", 0)`);
  await run("layout.reset");
  await a.waitFor(`!document.querySelector('${panel}')`);
  rmSync(wav);
  await run("sound.measure");
  await a.waitFor(`${q(".sound-scroll")}?.textContent.includes("check.wav")`, wait);
  expect(await a.ui(`!!${clipped}`)).toBe(false);
  if (shotDir) writeFileSync(join(shotDir, "sound-missing.png"), await a.capture());
});
