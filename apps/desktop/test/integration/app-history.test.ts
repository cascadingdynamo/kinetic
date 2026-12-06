/**
 * The History panel in the real window (Task 23 Part 2; look picks H1 B, H2 A): both tracks in one
 * list, newest first, each row naming its source; the toolbar's Undo and Undo Others' Change,
 * disabled while their track is empty; focusing or pointing at a row strikes through what choosing
 * it would undo, and choosing it undoes its track back to it in one step. No row moves meanwhile.
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrateText } from "@kinetic/project";
import { afterEach, describe, expect, it } from "vitest";
import { copyExample } from "../helpers/example.js";
import { expectSamePx } from "../helpers/same-px.js";
import { type AppHarness, launchApp } from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";

let app: AppHarness | undefined;
const temps: string[] = [];
afterEach(async () => {
  try {
    await app?.quit();
  } finally {
    app = undefined;
    for (const d of temps.splice(0)) removeTestDir(d);
  }
});

const H = "window.__kineticTest.history";
const L = "window.__kineticLayout";
const ROWS = "[...document.querySelectorAll('[data-panel-body=history] .k-history-row')]";
const ROW_STATE = `${ROWS}.map((r) => [r.dataset.track, r.dataset.done, r.dataset.struck ?? ""])`;
const ROW_BOXES = `${ROWS}.map((r) => { const b = r.getBoundingClientRect(); return [b.left, b.top, b.width, b.height]; })`;
const UNDO = (track: string) =>
  `document.querySelector('[data-panel-body=history] [data-history-undo=${track}]')`;
const set = (id: string, value: number, by: string) =>
  `${H}.applyBatch([{ type: "setProjectPref", payload: { id: "test.hist.${id}", value: ${value} } }], { by: ${JSON.stringify(by)} })`;

async function openWithHistory(): Promise<AppHarness> {
  const dir = mkdtempSync(join(tmpdir(), "kinetic-history-"));
  temps.push(dir);
  const proj = join(dir, "hello-short");
  copyExample(proj);
  // in the current format, so opening it asks nothing
  const file = join(proj, "project.json");
  const now = migrateText(readFileSync(file, "utf8"));
  if ("problem" in now) throw new Error(now.problem.message);
  // with a prefs object already, so each change touches only its own value (the first would
  // otherwise make `prefs`, which the agent's later change is inside: a conflict Undo asks about)
  writeFileSync(file, `${JSON.stringify({ ...JSON.parse(now.text), prefs: {} }, null, 2)}\n`);
  const a = await launchApp({ size: [1280, 800] });
  app = a;
  await a.ui(`window.kinetic.project.open(${JSON.stringify(proj)}).then(() => 0)`);
  await a.waitFor("!!window.__kineticPreview.store.getState().project", {
    label: "the project opened",
  });
  await a.ui(`${L}.showPanel('history'), 0`);
  await a.waitFor("!!document.querySelector('[data-panel-body=history]')", {
    label: "the History panel shown",
  });
  return a;
}

describe("History panel", () => {
  it("lists both tracks newest first; choosing a row undoes its track back to it, nothing moves", async () => {
    const a = await openWithHistory();
    // empty: no rows, both buttons disabled
    expect(await a.ui(`${ROWS}.length`)).toBe(0);
    expect(await a.ui(`${UNDO("you")}.disabled && ${UNDO("others")}.disabled`)).toBe(true);

    expect(await a.ui(set("a", 1, "you"))).toBe(true);
    expect(await a.ui(set("b", 1, "agent:Claude"))).toBe(true);
    expect(await a.ui(set("c", 1, "you"))).toBe(true);
    await a.whenSettled();
    await a.waitFor(`${ROWS}.length === 3`, { label: "three rows" });

    // newest first, one timeline of both tracks
    expect(await a.ui(ROW_STATE)).toEqual([
      ["you", "true", ""],
      ["others", "true", ""],
      ["you", "true", ""],
    ]);
    const names = (await a.ui(
      `${ROWS}.map((r) => r.querySelector('button').getAttribute('aria-label'))`,
    )) as string[];
    expect(names[0]).toMatch(/^Change Project Setting at .+, You$/);
    expect(names[1]).toMatch(/^Change Project Setting at .+, Agent: Claude$/);
    // the row says what choosing it does
    expect(
      await a.ui(`(() => { const b = ${ROWS}[2].querySelector('button');
        return document.getElementById(b.getAttribute('aria-describedby'))?.textContent; })()`),
    ).toBe("Choose a change to undo it and the later ones on its side.");
    expect(await a.ui(`!${UNDO("you")}.disabled && !${UNDO("others")}.disabled`)).toBe(true);

    // focusing the oldest of yours strikes through it and your later one, never the agent's
    const before = await a.ui(ROW_BOXES);
    await a.ui(`${ROWS}[2].querySelector('button').focus(), 0`);
    await a.waitFor(`${ROWS}[2].dataset.struck === "true"`, { label: "the row struck" });
    expect(await a.ui(ROW_STATE)).toEqual([
      ["you", "true", "true"],
      ["others", "true", ""],
      ["you", "true", "true"],
    ]);
    expectSamePx(await a.ui(ROW_BOXES), before, "rows while one is aimed at");

    // choosing it undoes both of yours in one step; the rows stay, undone, in place
    await a.ui(`${ROWS}[2].querySelector('button').click(), 0`);
    await a.waitFor(`${H}.entries().filter((e) => e.by === "you" && !e.done).length === 2`, {
      label: "your two changes undone",
    });
    await a.whenSettled();
    // the keyboard moved to the row still done, so what choosing it would undo shows
    expect(await a.ui(ROW_STATE)).toEqual([
      ["you", "false", ""],
      ["others", "true", "true"],
      ["you", "false", ""],
    ]);
    expectSamePx(await a.ui(ROW_BOXES), before, "rows after the undo");
    expect(await a.ui(`${UNDO("you")}.disabled`)).toBe(true);
    expect(await a.ui(`${UNDO("others")}.disabled`)).toBe(false);
    // the chosen row's button went with the undo: the keyboard is on the row still done
    expect(await a.ui(`document.activeElement === ${ROWS}[1].querySelector('button')`)).toBe(true);

    // Undo Others' Change takes the agent's back
    await a.ui(`${UNDO("others")}.click(), 0`);
    await a.waitFor(`${H}.entries().every((e) => !e.done)`, { label: "every change undone" });
    await a.waitFor(`${UNDO("others")}.disabled`, { label: "Undo Others' Change disabled" });
    expectSamePx(await a.ui(ROW_BOXES), before, "rows after Undo Others' Change");
  });
});
