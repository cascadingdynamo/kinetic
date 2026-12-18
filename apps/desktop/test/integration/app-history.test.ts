/**
 * The History panel in the real window (Task 23 Part 2; look picks H1 B, H2 A): both tracks in one
 * list, newest first, each row naming its source; the toolbar's Undo and Undo Agent Change,
 * disabled while their track is empty; the keyboard on a row, or the pointer, strikes through what
 * choosing it would undo, and choosing it undoes its track back to it in one step. No row moves
 * meanwhile: a change that arrives while the pointer or the keyboard is in the list waits until it
 * leaves. The list is one tab stop with arrow keys, which reach undone rows too; undo and redo keep
 * the keyboard on its row; a cut name shows its words in a tooltip. An
 * agent's request of several steps is one row with a count badge; its arrow button, or Right and
 * Left, shows and hides its steps under it (#289).
 */
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrateText } from "@kinetic/project";
import { afterEach, describe, expect, it } from "vitest";
import { noteAgentWrite } from "../../src/main/agent-write.js";
import { applyProjectBatch } from "../../src/main/project-write.js";
import { copyExample } from "../helpers/example.js";
import { expectSamePx } from "../helpers/same-px.js";
import { INTEGRATION_TIMEOUT_MS } from "../helpers/test-timeouts.js";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  clickOn,
  launchApp,
  press,
  slowWritesMs,
  tabInto,
} from "./app-harness.js";
import { removeTestDir, runCli } from "./electron-harness.js";

let app: AppHarness | undefined;
const temps: string[] = [];
afterEach(async () => {
  try {
    await app?.quit("cleanup");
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
const LIST = "[data-panel-body=history] .k-history-scroll";
const PLAYING = "window.__kineticPreview.store.getState().playback.playing";
const UNDO = (track: string) =>
  `document.querySelector('[data-panel-body=history] [data-history-undo=${track}]')`;
const set = (id: string, value: number, by: string) =>
  `${H}.applyBatch([{ type: "setProjectPref", payload: { id: "test.hist.${id}", value: ${value} } }], { by: ${JSON.stringify(by)} })`;

/** Rests the real pointer on the centre of `js`'s element (window coordinates: zoomed). */
async function pointAt(a: AppHarness, js: string): Promise<{ x: number; y: number }> {
  const c = (await a.ui(`(() => { const r = (${js}).getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`)) as { x: number; y: number };
  const zoom = await a.zoom();
  const at = { x: Math.round(c.x * zoom), y: Math.round(c.y * zoom) };
  a.input({ type: "mouseMove", ...at });
  await a.settle();
  return at;
}

/** The id of the History row under a window point. */
async function rowAt(a: AppHarness, at: { x: number; y: number }): Promise<unknown> {
  const z = await a.zoom();
  return a.ui(`document.elementFromPoint(${at.x / z}, ${at.y / z})
    ?.closest('.k-history-row')?.dataset.historyId ?? null`);
}

/** The folder of the project `openWithHistory` opened last. */
let opened = "";

async function openWithHistory(): Promise<AppHarness> {
  const dir = mkdtempSync(join(tmpdir(), "kinetic-history-"));
  temps.push(dir);
  const proj = join(dir, "hello-short");
  opened = proj;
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

/** An agent's change, one step of `request`: kinetic apply's write path and note, as the CLI makes
    them with --request. */
async function agentStep(i: number, request: string): Promise<void> {
  const r = await applyProjectBatch(
    opened,
    [{ type: "setProjectPref", payload: { id: `test.hist.step${i}`, value: i } }],
    {},
    undefined,
    undefined,
    undefined,
    undefined,
    {
      beforeWrite: async (w) => {
        await noteAgentWrite(opened, { before: w.bytes, next: w.next }, "agent:Claude", {
          label: `Step ${i}`,
          request,
        });
      },
    },
  );
  expect("problem" in r ? r.problem : undefined).toBeUndefined();
}

/**
 * A test's bound here: the runner's, plus what the most project writes one test makes, one after
 * another, add in the slow-disk mode (KINETIC_SLOW_IO, which the launch checks the app takes):
 * seven (four changes, an undo, two more changes), and one to spare.
 */
const HISTORY_TIMEOUT_MS =
  INTEGRATION_TIMEOUT_MS + slowWritesMs(8, Number(process.env.KINETIC_SLOW_IO || 0));

describe("History panel", { timeout: HISTORY_TIMEOUT_MS }, () => {
  it("dispatches Undo in the same turn as the first edit on each track (#274)", async () => {
    const a = await openWithHistory();
    for (const [i, by] of ["you", "agent:editor"].entries()) {
      // Dispatch in this turn, before the bridge can possibly answer.
      await a.ui(`(() => {
        const saved = ${set("pending", i + 1, by)};
        document.body.dispatchEvent(new KeyboardEvent("keydown", {
          key:"z",code:"KeyZ",ctrlKey:true,altKey:${i === 1},bubbles:true,cancelable:true
        }));
        return saved;
      })()`);
      await a.waitFor(`${H}.entries().filter(e=>!e.done).length === ${i + 1}`, {
        label: `Undo of ${by}'s first edit`,
      });
    }
  });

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
    ).toBe(
      "Choosing a row undoes its change and every later one on its track: yours or the agents'.",
    );
    expect(await a.ui(`!${UNDO("you")}.disabled && !${UNDO("others")}.disabled`)).toBe(true);

    // the list is one tab stop, on the newest row; the arrow keys move between rows
    const before = await a.ui(ROW_BOXES);
    await tabInto(a, LIST);
    expect(await a.ui(`document.activeElement === ${ROWS}[0].querySelector('button')`)).toBe(true);
    expect(await a.ui(`${ROWS}.map((r) => r.querySelector('button').tabIndex)`)).toEqual([
      0, -1, -1,
    ]);
    press(a, "Down");
    press(a, "Down");
    // the keyboard on the oldest of yours strikes through it and your later one, never the agent's
    await a.waitFor(`${ROWS}[2].dataset.struck === "true"`, { label: "the row struck" });
    expect(await a.ui(`document.activeElement === ${ROWS}[2].querySelector('button')`)).toBe(true);
    expect(await a.ui(ROW_STATE)).toEqual([
      ["you", "true", "true"],
      ["others", "true", ""],
      ["you", "true", "true"],
    ]);
    expectSamePx(await a.ui(ROW_BOXES), before, "rows while one is aimed at");

    // Enter chooses it: both of yours undone in one step; the rows stay, undone, in place
    press(a, "Enter");
    await a.waitFor(`${H}.entries().filter((e) => e.by === "you" && !e.done).length === 2`, {
      label: "your two changes undone",
    });
    await a.whenSettled();
    // the keyboard stays on the row it chose, now undone: there is nothing to preview there
    expect(await a.ui(ROW_STATE)).toEqual([
      ["you", "false", ""],
      ["others", "true", ""],
      ["you", "false", ""],
    ]);
    expectSamePx(await a.ui(ROW_BOXES), before, "rows after the undo");
    expect(await a.ui(`${UNDO("you")}.disabled`)).toBe(true);
    expect(await a.ui(`${UNDO("others")}.disabled`)).toBe(false);
    expect(await a.ui(`document.activeElement === ${ROWS}[2].querySelector('button')`)).toBe(true);

    // Undo Agent Change takes the agent's back
    await a.ui(`${UNDO("others")}.click(), 0`);
    await a.waitFor(`${H}.entries().every((e) => !e.done)`, { label: "every change undone" });
    await a.waitFor(`${UNDO("others")}.disabled`, { label: "Undo Agent Change disabled" });
    expectSamePx(await a.ui(ROW_BOXES), before, "rows after Undo Agent Change");
  });

  /** The place in the list of the row the keyboard is on (-1: none), and whether it is disabled. */
  const AT = `${ROWS}.findIndex((r) => r.querySelector('button') === document.activeElement)`;
  const FOCUS = `[${AT}, document.activeElement.getAttribute('aria-disabled')]`;
  const DONE = `${H}.entries().map((e) => e.done)`;
  const onRow = (a: AppHarness, i: number) => a.waitFor(`${AT} === ${i}`, { label: `on row ${i}` });

  it("undone rows: the keys reach them, Enter there does nothing, and undo and redo keep the focus on its row", async () => {
    const a = await openWithHistory();
    for (const [id, by] of [
      ["a", "you"],
      ["b", "agent:Claude"],
      ["c", "you"],
    ] as const)
      expect(await a.ui(set(id, 1, by))).toBe(true);
    await a.whenSettled();
    await a.waitFor(`${ROWS}.length === 3`, { label: "three rows" });
    const boxes = await a.ui(ROW_BOXES);
    const file = () => readFileSync(join(opened, "project.json"), "utf8");

    // Enter on your newest undoes it; the focus stays on that row, now disabled
    await tabInto(a, LIST);
    press(a, "Enter");
    await a.waitFor(`${H}.entries()[2].done === false`, { label: "your newest undone" });
    await a.whenSettled();
    expect(await a.ui(FOCUS)).toEqual([0, "true"]);
    expect(await a.ui("document.activeElement.getAttribute('aria-label')")).toMatch(
      /^Change Project Setting at .+, You, Undone$/,
    );
    // its focus ring shows, inside the row
    expect(await a.ui("getComputedStyle(document.activeElement).outlineStyle")).toBe("solid");
    expectSamePx(await a.ui(ROW_BOXES), boxes, "rows after the undo");

    // the keys reach done and undone rows alike
    press(a, "Down");
    await onRow(a, 1);
    press(a, "End");
    await onRow(a, 2);
    press(a, "Up");
    await onRow(a, 1);
    press(a, "Up");
    await onRow(a, 0);
    press(a, "End");
    await onRow(a, 2);
    press(a, "Home");
    await onRow(a, 0);

    // Enter and Space on the undone row change nothing
    const before = file();
    press(a, "Enter");
    press(a, "Space");
    await a.settle();
    await a.whenSettled();
    expect(file()).toBe(before);
    expect(await a.ui(DONE)).toEqual([true, true, false]);
    expect(await a.ui(`${PLAYING}`)).toBe(false);
    expect(await a.ui(ROW_STATE)).toEqual([
      ["you", "false", ""],
      ["others", "true", ""],
      ["you", "true", ""],
    ]);

    // Redo puts it back under the keyboard, which previews it again, and Enter undoes it again
    press(a, "Z", ["control", "shift"]);
    await a.waitFor(`${H}.entries()[2].done`, { label: "redone" });
    await a.whenSettled();
    expect(await a.ui(FOCUS)).toEqual([0, null]);
    await a.waitFor(`${ROWS}[0].dataset.struck === "true"`, { label: "the redone row struck" });
    press(a, "Enter");
    await a.waitFor(`${H}.entries()[2].done === false`, { label: "undone again" });
    await a.whenSettled();
    expect(await a.ui(FOCUS)).toEqual([0, "true"]);

    // the Undo shortcut, the keyboard on a row it undoes: it stays there too
    press(a, "End");
    await onRow(a, 2);
    press(a, "Z", ["control"]);
    await a.waitFor(`${H}.entries()[0].done === false`, { label: "your oldest undone" });
    await a.whenSettled();
    expect(await a.ui(FOCUS)).toEqual([2, "true"]);
  });

  it("an undone row with the focus that a new change drops gives the focus to the panel, never the page", async () => {
    const a = await openWithHistory();
    expect(await a.ui(set("a", 1, "you"))).toBe(true);
    expect(await a.ui(set("b", 1, "you"))).toBe(true);
    await a.whenSettled();
    await a.waitFor(`${ROWS}.length === 2`, { label: "two rows" });
    // a mouse click leaves the focus on the row without holding the list once the pointer leaves
    await clickOn(a, { js: `${ROWS}[0].querySelector('button')` });
    await a.waitFor(`${H}.entries()[1].done === false`, { label: "your newest undone" });
    await a.whenSettled();
    expect(await a.ui(FOCUS)).toEqual([0, "true"]);
    await a.ui(`window.__droppedRow = document.activeElement, 0`);
    await pointAt(a, UNDO("you"));
    expect(await a.ui(set("c", 1, "you"))).toBe(true);
    await a.waitFor("!window.__droppedRow.isConnected", { label: "the undone row dropped" });
    expect(await a.ui("document.activeElement.dataset.panelHost")).toBe("history");
  });

  it("an open request stays open under the keyboard when the agent's next change drops its undone step", async () => {
    const a = await openWithHistory();
    for (const i of [1, 2]) {
      await agentStep(i, "req-1");
      await a.waitFor(`${H}.entries().length === ${i}`, { label: `step ${i}`, timeoutMs: 30_000 });
    }
    await a.whenSettled();
    await a.waitFor(`${ROWS}.length === 1`, { label: "one row for the request" });
    await tabInto(a, LIST);
    press(a, "Right");
    await a.waitFor(`${ROWS}.length === 3`, { label: "the steps shown" });
    press(a, "Down");
    await onRow(a, 1);
    press(a, "Enter");
    await a.waitFor(`${DONE}.join() === "true,false"`, { label: "step 2 undone" });
    await a.whenSettled();
    await a.ui("window.__heldRow = document.activeElement, 0");
    const boxes = await a.ui(ROW_BOXES);

    // a change under another request drops step 2: the rows and the focus stay
    await agentStep(3, "req-2");
    await a.waitFor(`${DONE}.join() === "true,true"`, { label: "step 2 dropped" });
    await a.whenSettled();
    expect(await a.ui(`${ROWS}.length`)).toBe(3);
    expectSamePx(await a.ui(ROW_BOXES), boxes, "rows while the keyboard is in the list");
    expect(await a.ui("window.__heldRow === document.activeElement")).toBe(true);
    expect(await a.ui(FOCUS)).toEqual([1, "true"]);
    // the keys still close and open it
    press(a, "Left");
    await onRow(a, 0);
    press(a, "Left");
    await a.waitFor(`${ROWS}.length === 1`, { label: "the steps hidden" });
    press(a, "Right");
    await a.waitFor(`${ROWS}.length === 3`, { label: "the steps shown again" });
    press(a, "Down");
    await onRow(a, 1);

    // the window goes to the background (a blur that names nowhere, the focus still on the row):
    // the list is let go, and the dropped row's focus goes to the panel
    await a.ui(
      "document.activeElement.dispatchEvent(new FocusEvent('focusout', { bubbles: true })), 0",
    );
    await a.waitFor(`${ROWS}.length === 2`, { label: "the list let go" });
    expect(await a.ui("document.activeElement.dataset.panelHost")).toBe("history");
  });

  it("after a click nothing stays struck, and Space plays without undoing", async () => {
    const a = await openWithHistory();
    expect(await a.ui(set("a", 1, "you"))).toBe(true);
    expect(await a.ui(set("b", 1, "agent:Claude"))).toBe(true);
    expect(await a.ui(set("c", 1, "you"))).toBe(true);
    await a.whenSettled();
    await a.waitFor(`${ROWS}.length === 3`, { label: "three rows" });

    // the real pointer on the oldest of yours strikes it and your later one
    await pointAt(a, `${ROWS}[2]`);
    await a.waitFor(`${ROWS}[2].dataset.struck === "true"`, { label: "the pointed-at row struck" });
    expect(await a.ui(ROW_STATE)).toEqual([
      ["you", "true", "true"],
      ["others", "true", ""],
      ["you", "true", "true"],
    ]);

    // a click undoes them; the focus stays on the row clicked, and nothing is struck
    await clickOn(a, { js: `${ROWS}[2].querySelector('button')` });
    await a.waitFor(`${H}.entries().filter((e) => e.by === "you" && !e.done).length === 2`, {
      label: "your two changes undone",
    });
    await a.whenSettled();
    expect(await a.ui(ROW_STATE)).toEqual([
      ["you", "false", ""],
      ["others", "true", ""],
      ["you", "false", ""],
    ]);

    // after a mouse click, Space plays: the focused row is not chosen
    const count = await a.ui(`${H}.entries().filter((e) => e.done).length`);
    press(a, "Space");
    await a.waitFor(PLAYING, { label: "playing" });
    await a.ui("window.__kineticPreview.store.getState().pause(), 0");
    await a.whenSettled();
    expect(await a.ui(`${H}.entries().filter((e) => e.done).length`)).toBe(count);
  });

  /**
   * Review r3 R-I3: the panel ignored any click within 300 ms of its rows changing, so a click
   * made just after an arrival was lost with no sign (the old flake of the test above). Now a
   * click is ignored only when the row under the pointer isn't the one the pointer entered (it
   * moved under a resting pointer), and a click from the keyboard never is. Run inside the page,
   * so the click lands within a millisecond of the rows arriving, whatever the machine's load.
   */
  it("a click right after the rows change is not lost (r3 R-I3)", async () => {
    const a = await openWithHistory();
    const undoneMine = `${H}.entries().filter((e) => e.by === "you" && !e.done).length`;
    const enter = (i: number) =>
      `${ROWS}[${i}].dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }))`;
    const click = (i: number, detail: number) =>
      `${ROWS}[${i}].querySelector("button").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: ${detail} }))`;
    const arriveThen = (then: string) => `(async () => {
      ${set("a", 1, "you")}; ${set("b", 1, "agent:Claude")}; ${set("c", 1, "you")};
      // the moment the rows are in the page (an observer, no timer), the pointer acts
      await new Promise((done) => {
        const seen = () => ${ROWS}.length >= 3 && (watch.disconnect(), done(0), true);
        const watch = new MutationObserver(seen);
        watch.observe(document.body, { childList: true, subtree: true });
        seen();
      });
      ${then};
      return 0;
    })()`;

    // the pointer arrives on the oldest of yours and clicks at once: both of yours undone
    await a.ui(arriveThen(`${enter(2)}; ${click(2, 1)}`));
    await a.waitFor(`${undoneMine} === 2`, { label: "the click undid your two changes" });
  });

  it("a click on a row other than the one the pointer entered is ignored; the keyboard's never is", async () => {
    const a = await openWithHistory();
    const undoneMine = `${H}.entries().filter((e) => e.by === "you" && !e.done).length`;
    const enter = (i: number) =>
      `${ROWS}[${i}].dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }))`;
    const click = (i: number, detail: number) =>
      `${ROWS}[${i}].querySelector("button").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: ${detail} }))`;
    expect(await a.ui(set("a", 1, "you"))).toBe(true);
    expect(await a.ui(set("b", 1, "agent:Claude"))).toBe(true);
    expect(await a.ui(set("c", 1, "you"))).toBe(true);
    await a.whenSettled();
    await a.waitFor(`${ROWS}.length === 3`, { label: "three rows" });
    // the pointer entered the newest row; a pointer click lands on the oldest: the row moved
    // under it, so nothing happens
    await a.ui(`${enter(0)}, ${click(2, 1)}, 0`);
    await a.whenSettled();
    expect(await a.ui(undoneMine)).toBe(0);
    // a click from the keyboard (Enter: no pointer) on the same row is chosen
    await a.ui(`${click(2, 0)}, 0`);
    await a.waitFor(`${undoneMine} === 2`, {
      label: "the keyboard's click undid your two changes",
    });
  });

  it("a change that arrives under the pointer waits until it leaves the list: no row moves", async () => {
    const a = await openWithHistory();
    for (const [id, by] of [
      ["a", "you"],
      ["b", "agent:Claude"],
      ["c", "you"],
      ["d", "agent:Claude"],
    ] as const)
      expect(await a.ui(set(id, 1, by))).toBe(true);
    // your newest undone: a new change of yours drops it
    await a.ui(`${UNDO("you")}.click(), 0`);
    await a.waitFor(`${H}.entries().filter((e) => !e.done).length === 1`, { label: "one undone" });
    await a.whenSettled();
    await a.waitFor(`${ROWS}.length === 4`, { label: "four rows" });

    const at = await pointAt(a, `${ROWS}[2]`);
    const under = await rowAt(a, at);
    expect(under).not.toBe(null);
    const before = await a.ui(ROW_BOXES);
    const ids = await a.ui(`${ROWS}.map((r) => r.dataset.historyId)`);

    // an agent's change arrives and a change of yours drops your undone row
    expect(await a.ui(set("e", 1, "agent:Claude"))).toBe(true);
    expect(await a.ui(set("f", 1, "you"))).toBe(true);
    await a.waitFor(`${H}.entries().length === 5`, { label: "the history changed" });
    await a.whenSettled();
    expect(await a.ui(`${ROWS}.map((r) => r.dataset.historyId)`)).toEqual(ids);
    expect(await rowAt(a, at)).toBe(under);
    expectSamePx(await a.ui(ROW_BOXES), before, "rows while the pointer is in the list");

    // the pointer leaves: the list shows them
    await pointAt(a, UNDO("you"));
    await a.waitFor(`${ROWS}.length === 5`, { label: "the held changes shown" });
    expect(await a.ui(`${ROWS}.map((r) => [r.dataset.track, r.dataset.done])`)).toEqual([
      ["you", "true"],
      ["others", "true"],
      ["others", "true"],
      ["others", "true"],
      ["you", "true"],
    ]);
  });

  it("a project opened while the pointer rests in the list clears the rows (r3 A-m1)", async () => {
    const a = await openWithHistory();
    expect(await a.ui(set("a", 1, "you"))).toBe(true);
    expect(await a.ui(set("b", 1, "agent:Claude"))).toBe(true);
    await a.whenSettled();
    await a.waitFor(`${ROWS}.length === 2`, { label: "two rows" });
    await pointAt(a, `${ROWS}[1]`);
    expect(await a.ui(`!!document.querySelector('${LIST}[data-history-held]')`)).toBe(true);

    // another project opens (as a shortcut would) with the pointer still in the list: the old
    // project's rows don't stay, marked undone
    await a.ui(`window.kinetic.project.open(${JSON.stringify(opened)}).then(() => 0)`);
    await a.waitFor(`${H}.entries().length === 0`, { label: "the history cleared" });
    await a.whenSettled();
    expect(await a.ui(`${ROWS}.length`)).toBe(0);

    // the pointer leaves where the list was: nothing is held, so new changes show
    await pointAt(a, UNDO("you"));
    expect(await a.ui(set("c", 2, "you"))).toBe(true);
    expect(await a.ui(set("d", 2, "you"))).toBe(true);
    await a.whenSettled();
    await a.waitFor(`${ROWS}.length === 2`, { label: "the new project's rows" });
    expect(await a.ui(`!!document.querySelector('${LIST}[data-history-held]')`)).toBe(false);
  });

  it("a project opened while the keyboard is on a row lets the list go: the new one's changes show", async () => {
    const a = await openWithHistory();
    expect(await a.ui(set("a", 1, "you"))).toBe(true);
    await a.whenSettled();
    await a.waitFor(`${ROWS}.length === 1`, { label: "one row" });
    await tabInto(a, LIST);
    expect(await a.ui(`!!document.querySelector('${LIST}[data-history-held]')`)).toBe(true);
    await a.ui(`window.kinetic.project.open(${JSON.stringify(opened)}).then(() => 0)`);
    await a.waitFor(`${H}.entries().length === 0`, { label: "the history cleared" });
    await a.whenSettled();
    expect(await a.ui("document.activeElement !== document.body")).toBe(true);
    expect(await a.ui(set("b", 2, "you"))).toBe(true);
    expect(await a.ui(set("c", 2, "you"))).toBe(true);
    await a.whenSettled();
    await a.waitFor(`${ROWS}.length === 2`, { label: "the new project's rows" });
    expect(await a.ui(`!!document.querySelector('${LIST}[data-history-held]')`)).toBe(false);
  });

  it.skipIf(process.platform === "win32")(
    "a change kept unsaved while the keyboard is on a row leaves the focus there (r3 A-m2)",
    async () => {
      const a = await openWithHistory();
      expect(await a.ui(set("a", 1, "you"))).toBe(true);
      await a.whenSettled();
      await a.waitFor(`${ROWS}.length === 1`, { label: "one row" });
      await tabInto(a, LIST);
      const ROW_FOCUSED = `document.activeElement === ${ROWS}[0].querySelector('button')`;
      expect(await a.ui(ROW_FOCUSED)).toBe(true);

      // the folder can't be written (a disk error): the next change is kept unsaved, and the
      // rows can't be chosen until it saves
      chmodSync(opened, 0o555);
      try {
        await a.ui(
          `${H}.applyBatch([{ type: "setProjectPref", payload: { id: "test.hist.b", value: 1 } }], { by: "agent:Claude" }).then(() => 0)`,
        );
        await a.waitFor(`${H}.unsavedCount() > 0`, { label: "a change kept unsaved" });
        await a.whenSettled();
        expect(await a.ui(`!!document.activeElement?.closest('${LIST}')`)).toBe(true);
        // the row says it can't be chosen now, and stays where the keyboard is
        expect(await a.ui("document.activeElement.getAttribute('aria-disabled')")).toBe("true");
      } finally {
        chmodSync(opened, 0o755);
      }
    },
  );

  it("a narrow panel gives the time's room to the name, and a cut name shows its words", async () => {
    const a = await openWithHistory();
    expect(await a.ui(set("a", 1, "agent:Claude"))).toBe(true);
    await a.whenSettled();
    await a.waitFor(`${ROWS}.length === 1`, { label: "one row" });
    const TIME = `${ROWS}[0].querySelector('.k-history-time')`;
    const NAME = `${ROWS}[0].querySelector('.k-history-name')`;
    const PANEL = "document.querySelector('[data-panel-body=history]')";
    // wide enough for the time, whatever width the dock gave the panel in this window (a smaller
    // screen shrinks the window, and the dock's panels with it: Windows fits it to the screen)
    await a.ui(`${PANEL}.style.width = '320px', 0`);
    await a.waitFor(`${TIME}.getBoundingClientRect().width > 0`, { label: "the time is shown" });

    await a.ui(`${PANEL}.style.width = '180px', 0`);
    await a.waitFor(`${TIME}.getBoundingClientRect().width === 0`, { label: "the time gives way" });
    await a.waitFor(`${NAME}.scrollWidth > ${NAME}.clientWidth`, { label: "the name is cut" });
    await pointAt(a, NAME);
    await a.waitFor("!!document.querySelector('[role=tooltip]')", { label: "the name's tooltip" });
    expect(await a.ui("document.querySelector('[role=tooltip]').textContent")).toMatch(
      /^Change Project Setting at \d{1,2}:\d{2}/,
    );
  });

  it("a name cut while the pointer rests on it shows its tooltip without the pointer moving (kit Tooltip)", async () => {
    const a = await openWithHistory();
    expect(await a.ui(set("a", 1, "agent:Claude"))).toBe(true);
    await a.whenSettled();
    await a.waitFor(`${ROWS}.length === 1`, { label: "one row" });
    const TIME = `${ROWS}[0].querySelector('.k-history-time')`;
    const NAME = `${ROWS}[0].querySelector('.k-history-name')`;
    const PANEL = "document.querySelector('[data-panel-body=history]')";
    await a.ui(`${PANEL}.style.width = '320px', 0`);
    await a.waitFor(`${TIME}.getBoundingClientRect().width > 0`, { label: "the time is shown" });
    // the pointer comes while nothing is cut (no tip to show yet), near the name's start, which
    // stays under it when the panel narrows
    const c =
      (await a.ui(`(() => { const r = (${NAME}).querySelector('span').getBoundingClientRect();
      return { x: r.x + 4, y: r.y + r.height / 2 }; })()`)) as { x: number; y: number };
    const zoom = await a.zoom();
    a.input({ type: "mouseMove", x: Math.round(c.x * zoom), y: Math.round(c.y * zoom) });
    await a.settle();
    expect(await a.ui("!!document.querySelector('[role=tooltip]')")).toBe(false);
    await a.ui(`${PANEL}.style.width = '180px', 0`);
    await a.waitFor(`${TIME}.getBoundingClientRect().width === 0`, { label: "the time gives way" });
    await a.waitFor("!!document.querySelector('[role=tooltip]')", { label: "the name's tooltip" });
    expect(await a.ui("document.querySelector('[role=tooltip]').textContent")).toMatch(
      /^Change Project Setting at \d{1,2}:\d{2}/,
    );
  });

  it("an agent's request is one row: its arrow and Right, Left show and hide its steps; a step undoes back to it (#289)", async () => {
    const a = await openWithHistory();
    const step = async (i: number) => {
      await agentStep(i, "req-1");
      await a.waitFor(`${H}.entries().filter((e) => e.by === "agent:Claude").length === ${i}`, {
        label: `the agent's step ${i}`,
        timeoutMs: 30_000,
      });
    };
    await step(1);
    // your change between two steps keeps its own row
    expect(await a.ui(set("mine", 1, "you"))).toBe(true);
    await a.whenSettled();
    await step(2);
    await step(3);
    await a.whenSettled();
    await a.waitFor(`${ROWS}.length === 2`, { label: "one row for the request, one for yours" });
    const GROUP = "[data-panel-body=history] .k-history-row[data-group]";
    const label = (await a.ui(
      `document.querySelector(${JSON.stringify(GROUP)}).querySelector('button').getAttribute('aria-label')`,
    )) as string;
    expect(label).toMatch(/^Step 3, 3 Changes at .+, Agent: Claude$/);
    expect(await a.ui(`document.querySelector('${GROUP} [data-badge]').textContent`)).toBe("3");
    const FOLD = `${GROUP} .k-history-fold button`;
    expect(await a.ui(`document.querySelector('${FOLD}').getAttribute('aria-expanded')`)).toBe(
      "false",
    );
    // the pointer's arrow is out of the tree (only treeitems and groups belong in one)
    expect(
      await a.ui(`document.querySelector('${GROUP} .k-history-fold').getAttribute('aria-hidden')`),
    ).toBe("true");
    // a tree: the row the keyboard is on is a treeitem that says whether its steps show
    const TREE = "document.querySelector('[data-panel-body=history] [role=tree]')";
    expect(await a.ui(`${TREE}.getAttribute('aria-label')`)).toBe("Changes, Newest First");
    const ROW_BTN = `document.querySelector('${GROUP} .k-history-cells')`;
    const tree = (el: string) =>
      a.ui(
        `['role', 'aria-level', 'aria-setsize', 'aria-posinset', 'aria-expanded'].map((n) => ${el}.getAttribute(n))`,
      );
    expect(await tree(ROW_BTN)).toEqual(["treeitem", "1", "2", "1", "false"]);
    expect(await tree(`${ROWS}[1].querySelector('.k-history-cells')`)).toEqual([
      "treeitem",
      "1",
      "2",
      "2",
      null,
    ]);
    const before = (await a.ui(ROW_BOXES)) as number[][];
    const shots = process.env.KINETIC_SHOTS_DIR;
    const shot = async (name: string) => {
      if (!shots) return;
      mkdirSync(shots, { recursive: true });
      writeFileSync(join(shots, name), await a.capture());
    };
    await shot("history-request-closed.png");

    // the keyboard: Right opens it, the steps under it, newest first; the row above stays put
    await tabInto(a, LIST);
    expect(await a.ui(`document.activeElement === ${ROWS}[0].querySelector('button')`)).toBe(true);
    press(a, "Right");
    await a.waitFor(`${ROWS}.length === 5`, { label: "the steps shown" });
    expect(await a.ui(`${ROW_BTN}.getAttribute('aria-expanded')`)).toBe("true");
    // the open row owns its steps' group
    expect(
      await a.ui(
        `${ROW_BTN}.getAttribute('aria-owns') === document.querySelector('[data-panel-body=history] [role=group]').id`,
      ),
    ).toBe(true);
    // its steps, a group under it, one level in
    expect(await tree(`${ROWS}[2].querySelector('.k-history-cells')`)).toEqual([
      "treeitem",
      "2",
      "3",
      "2",
      null,
    ]);
    expect(await a.ui(`${ROWS}[2].closest('[role=group]') !== null`)).toBe(true);
    expect(
      await a.ui(`${ROWS}.map((r) => r.querySelector('.k-history-name').textContent)`),
    ).toEqual(["Step 3", "Step 3", "Step 2", "Step 1", "Change Project Setting"]);
    expectSamePx(
      ((await a.ui(ROW_BOXES)) as number[][]).slice(0, 1),
      before.slice(0, 1),
      "the request's row",
    );
    // Down moves into the steps, Left back to the request's row, Left again closes it
    press(a, "Down");
    await a.settle();
    expect(await a.ui(`document.activeElement === ${ROWS}[1].querySelector('button')`)).toBe(true);
    press(a, "Left");
    await a.settle();
    expect(await a.ui(`document.activeElement === ${ROWS}[0].querySelector('button')`)).toBe(true);
    press(a, "Left");
    await a.waitFor(`${ROWS}.length === 2`, { label: "the steps hidden" });
    expectSamePx(await a.ui(ROW_BOXES), before, "rows after closing");

    // the pointer: its arrow button opens it
    await clickOn(a, FOLD);
    await a.waitFor(`${ROWS}.length === 5`, { label: "the steps shown by the arrow" });
    expect(await a.ui(`document.querySelector('${FOLD}').getAttribute('aria-expanded')`)).toBe(
      "true",
    );
    await a.whenSettled();
    await shot("history-request-open.png");

    // choosing a step undoes the request back to it: steps 3 and 2, never step 1 or yours
    await clickOn(a, { js: `${ROWS}[2].querySelector('button')` });
    await a.waitFor(
      `${H}.entries().filter((e) => e.by === "agent:Claude" && !e.done).length === 2`,
      { label: "steps 3 and 2 undone" },
    );
    await a.whenSettled();
    expect(
      ((await a.ui(`${H}.entries()`)) as { by: string; done: boolean }[]).map((e) => e.done),
    ).toEqual([true, true, false, false]);

    // the keyboard on the request's row: Undo Agent Change undoes the rest of it in place
    const run = (id: string) =>
      a.ui(`window.__kineticTest.api.runCommand(${JSON.stringify(id)}).then(() => 0)`);
    press(a, "Home");
    await onRow(a, 0);
    await run("history.undoOthers");
    await a.waitFor(`${DONE}.join() === "false,true,false,false"`, { label: "the request undone" });
    await a.whenSettled();
    expect(await a.ui(FOCUS)).toEqual([0, "true"]);
    expect(await a.ui("document.activeElement.getAttribute('aria-label')")).toMatch(
      /, 3 Changes, .+, Agent: Claude, Undone$/,
    );
    // undone, it still closes and opens by key, and its undone steps are reached
    press(a, "Left");
    await a.waitFor(`${ROWS}.length === 2`, { label: "the undone steps hidden" });
    press(a, "Right");
    await a.waitFor(`${ROWS}.length === 5`, { label: "the undone steps shown" });
    press(a, "Right");
    await onRow(a, 1);
    press(a, "Left");
    await onRow(a, 0);
    press(a, "Enter");
    await a.settle();
    await a.whenSettled();
    expect(await a.ui(DONE)).toEqual([false, true, false, false]);

    // Redo Agent Change puts it back whole; the keyboard is still on it, and Enter undoes it
    await run("history.redoOthers");
    await a.waitFor(`${DONE}.every(Boolean)`, { label: "the request redone" });
    await a.whenSettled();
    expect(await a.ui(FOCUS)).toEqual([0, null]);
    press(a, "Enter");
    await a.waitFor(`${DONE}.join() === "false,true,false,false"`, { label: "undone by Enter" });
    await a.whenSettled();
    expect(await a.ui(FOCUS)).toEqual([0, "true"]);
  });

  it("Undo over an agent's later kinetic apply asks with both named, and Cancel undoes nothing (copy round, release 3; fix 1: C1)", async () => {
    const a = await openWithHistory();
    expect(
      await a.ui(
        `${H}.applyBatch([{ type: "setProp", payload: { clip: "title", path: ["transform", "opacity"], value: 0.5 } }], { by: "you" })`,
      ),
    ).toBe(true);
    await a.whenSettled();
    // the agent's change as a real agent makes it: kinetic apply, from another process, with no
    // label, so the page records a save with no calls, named by what it touched
    const dir = mkdtempSync(join(tmpdir(), "kinetic-apply-"));
    temps.push(dir);
    const batch = join(dir, "batch.json");
    writeFileSync(
      batch,
      JSON.stringify({
        calls: [
          {
            type: "setProp",
            payload: { clip: "title", path: ["transform", "opacity"], value: 0.25 },
          },
        ],
      }),
    );
    const r = await runCli(["apply", opened, batch, "--as", "Claude", "--json"], {
      cwd: dir,
      env: { KINETIC_DIAGNOSTICS_DIR: join(dir, "diagnostics") },
    });
    expect(r.code, r.stderr).toBe(0);
    await a.waitFor(`${ROWS}.length === 2`, { label: "both changes listed", timeoutMs: 30_000 });
    expect(await a.ui(`${ROWS}[0].textContent`)).toContain("Change Opacity");
    await a.ui(`${UNDO("you")}.click(), 0`);
    const DIALOG = "document.querySelector('[data-confirm-host] dialog[open]')";
    await a.waitFor(`!!${DIALOG}`, { label: "the conflict question" });
    const text = (await a.ui(`${DIALOG}.textContent`)) as string;
    expect(text).toContain("Undo “Change Opacity” and Claude's “Change Opacity”?");
    expect(text).toContain(
      "Claude changed Opacity of “TitleSlam” after you. Undoing yours also undoes Claude's.",
    );
    expect(await a.ui(`${DIALOG}.querySelector('[data-confirm-ok]').textContent`)).toBe(
      "Undo Both",
    );
    expect(await a.ui(`${DIALOG}.querySelector('[data-confirm-cancel]').textContent`)).toBe(
      "Cancel",
    );
    const shots = process.env.KINETIC_SHOTS_DIR;
    if (shots) {
      await a.waitFor(ANIMATIONS_DONE, { label: "the dialog's fade-in finished" });
      mkdirSync(shots, { recursive: true });
      writeFileSync(join(shots, "history-conflict-dialog.png"), await a.capture());
    }
    await clickOn(a, "[data-confirm-cancel]");
    await a.waitFor(`!${DIALOG}`, { label: "the question closed" });
    await a.whenSettled();
    expect(await a.ui(`${ROWS}.map((r) => r.dataset.done)`)).toEqual(["true", "true"]);
  });
});
