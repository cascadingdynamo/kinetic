/** Measure a generated WAV in the real, muted app, then use the reading beside the Timeline. */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { SoundAnswer } from "../../src/shared/bridge.js";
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
  // raw-key: a held Enter across the button's switch to Cancel must still mean one press.
  a.input({ type: "keyDown", keyCode: "Return" });
  a.input({ type: "char", keyCode: "\r" });
  a.input({ type: "keyDown", keyCode: "Return", modifiers: ["isautorepeat"] });
  a.input({ type: "char", keyCode: "\r", modifiers: ["isautorepeat"] });
  a.input({ type: "keyUp", keyCode: "Return" });
  await a.waitFor(`${STORE}.sound && ${STORE}.sound.status !== "running"`, wait);
  expect(await a.ui(`[${STORE}.sound.run, ${STORE}.sound.status]`)).toEqual([1, "done"]);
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

  // The second click of a double click does nothing. A fresh click can still cancel.
  expect(
    await a.ui(`(async () => {
    const action = ${start};
    action.click();
    await Promise.resolve();
    action.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 2 }));
    const during = [action.dataset.command, ${STORE}.sound.status];
    action.click();
    return during;
  })()`),
  ).toEqual(["sound.cancel", "running"]);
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
  for (const modifier of ["alt", "control", "meta"] as const) {
    press(a, "ArrowDown", [modifier]);
    await a.settle();
    expect(await a.ui(`document.activeElement === ${clipped}`), modifier).toBe(true);
  }
  press(a, "ArrowDown");
  await a.waitFor(
    `document.activeElement === ${q('[data-sound-list="clipped"] li:nth-child(2) button')}`,
  );
  press(a, "Space");
  await a.waitFor(`${frame} === 60`);

  // The second stretch still points two seconds into the project after changing the rate.
  await a.ui(
    `window.__kineticTest.history.applyBatch([{type:"updateSettings", payload:{fps:60}}], {by:"you"}).then(() => 0)`,
  );
  await a.waitFor(`${STORE}.project.fps === 60 && !!${stale}`, wait);
  const second = q('[data-sound-list="clipped"] li:nth-child(2) button');
  expect(await a.ui(`${second}.getAttribute("aria-label")`)).toContain("Frame 120,");
  expect(await a.ui(`(${second}.click(), ${frame})`)).toBe(120);
  await run("app.undo");
  await a.waitFor(`${STORE}.project.fps === 30 && !${stale}`, wait);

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
  // Even a group just 60px tall including its tab must scroll to a focused finding.
  await a.ui(`(document.querySelector('${panel}').style.height = "28px", ${second}.focus(), 0)`);
  press(a, "Tab");
  await a.waitFor(`document.activeElement === ${silent}`);
  await a.settle();
  const reachable = (button: string) =>
    a.ui(`(() => {
    const row = ${button};
    const b = row.getBoundingClientRect();
    return row.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
  })()`);
  expect(await reachable(silent)).toBe(true);
  if (shotDir) writeFileSync(join(shotDir, "sound-short.png"), await a.capture());
  await run("window.show.sound");
  await a.waitFor(`document.activeElement === ${start}`);
  expect(await reachable(start)).toBe(true);
  if (shotDir) writeFileSync(join(shotDir, "sound-return.png"), await a.capture());

  // Control completion so we can tab into the previous reading while the new one runs.
  const answer = (await a.ui(`${STORE}.sound.answer`)) as Extract<SoundAnswer, { key: string }>;
  const job = (status: "running" | "done", value: SoundAnswer) =>
    a.ui(`window.__kineticPreview.store.setState({ sound: { ...${STORE}.sound,
      status: "${status}", answer: ${JSON.stringify(value)} } })`);
  const elsewhere = `document.querySelector('${track("solo")}')`;
  const empty = { ...answer, check: { ...answer.check, sound: null } };
  if (!answer.check.sound) throw new Error("Expected a measured mix");
  const corrected = {
    ...answer,
    check: {
      ...answer.check,
      sound: {
        ...answer.check.sound,
        clipped: { count: 0, frames: 0, stretches: [] },
      },
    },
  };
  for (const [target, next] of [
    [peak, empty],
    [clipped, corrected],
    [peak, { problem: "failed" }],
    [elsewhere, empty],
  ] as const) {
    await job("running", answer);
    const cancel = q('[data-command="sound.cancel"]');
    await a.waitFor(`!!${cancel}`);
    await a.ui(`(${cancel}.focus(), 0)`);
    press(a, "Tab");
    await a.waitFor(`document.activeElement === ${peak}`);
    if (target === clipped) press(a, "Tab");
    if (target === elsewhere) await a.ui(`(${elsewhere}.focus(), 0)`);
    await a.waitFor(`document.activeElement === ${target}`);
    await job("done", next);
    await a.waitFor(`!!${start} && !${clipped}`);
    expect(
      await a.ui(`document.activeElement === ${target === elsewhere ? elsewhere : start}`),
      target,
    ).toBe(true);
    if (target !== elsewhere) expect(await reachable(start)).toBe(true);
  }
  await a.ui(`(document.querySelector('${panel}').style.cssText = "", 0)`);
  // A former, longer mix. Both clipped stretches and both cuts now jump to frame 89.
  await job("done", {
    key: "longer",
    check: {
      ...answer.check,
      frames: 150,
      sound: {
        ...answer.check.sound,
        clips: 2,
        clipped: {
          count: 2,
          frames: 2,
          stretches: [120, 140].map((from_frame) => ({ from_frame, to_frame: from_frame })),
        },
        broken: [
          { clip_id: "one", clip_name: "Old", from_frame: 145 },
          { clip_id: "gone", clip_name: "check.wav", from_frame: 145 },
        ],
      },
    },
  });
  await a.waitFor(`!!${q('[data-sound-list="broken"] button')}`);
  const { names, problems } = await a.axNames();
  expect(problems).toEqual([]);
  expect(names.filter((name) => name.includes("Go to Frame 89,"))).toHaveLength(4);
  expect(
    names.filter((name) => name.includes("check.wav") && name.includes("Original Frame")),
  ).toHaveLength(2);
  expect(await a.ui(`(${second}.click(), ${frame})`)).toBe(89);
  if (shotDir) writeFileSync(join(shotDir, "sound-remapped.png"), await a.capture());

  await run("layout.reset");
  await a.waitFor(`!document.querySelector('${panel}')`);
  rmSync(wav);
  await run("sound.measure");
  await a.waitFor(`${q(".sound-scroll")}?.textContent.includes("check.wav")`, wait);
  expect(await a.ui(`!!${clipped}`)).toBe(false);
  if (shotDir) writeFileSync(join(shotDir, "sound-missing.png"), await a.capture());
});
