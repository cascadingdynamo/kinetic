/** Reviewing an agent's draft in the real window (#401): accepted as one History entry on the
    others track, taken back by Undo Agent Change; or discarded, with the project left alone. */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createOperationContext } from "@kinetic/project";
import { expect, it } from "vitest";
import { readDraftView } from "../../src/main/draft-view.js";
import { copyExample } from "../helpers/example.js";
import { INTEGRATION_TIMEOUT_MS, slowWritesMs } from "../helpers/test-timeouts.js";
import { type AppHarness, clickOn, INPUT_WAIT_MS, launchApp } from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";

/** What the slow-disk mode adds, as project writes (`slowWritesMs`): an accept takes 145 file steps
    (its review again, the marks beside the draft, the write) and a discard 64, where a plain write
    takes about 24. A whole test makes fewer than 336. */
const slow = Number(process.env.KINETIC_SLOW_IO || 0);
const TEST_MS = INTEGRATION_TIMEOUT_MS + slowWritesMs(14, slow);
const accepted = { timeoutMs: INPUT_WAIT_MS + slowWritesMs(7, slow) };
const undone = { timeoutMs: INPUT_WAIT_MS + slowWritesMs(2, slow) };
const discarded = { timeoutMs: INPUT_WAIT_MS + slowWritesMs(4, slow) };

const rows = "[data-drafts] .k-drafts-row";
const entries = "window.__kineticTest.history.entries()";
const run = (app: AppHarness, id: string) =>
  app.ui(`window.__kineticTest.api.runCommand(${JSON.stringify(id)}).then(()=>0)`);

/** A draft of two changes. The size must differ from the project's: a draft with nothing to change
    isn't stored. */
async function staged(dir: string, id = "r1", size = { width: 640, height: 360 }) {
  const key = { agent: "Test", id };
  const ctx = createOperationContext();
  const first = await readDraftView(dir, key, null, ctx);
  const a = await first.stage([{ type: "updateSettings", payload: { width: size.width } }], {
    allowed: async () => true,
  });
  if ("problem" in a || !a.revision) throw new Error("not staged");
  const next = await readDraftView(dir, key, a.revision, ctx);
  const b = await next.stage([{ type: "updateSettings", payload: { height: size.height } }], {
    allowed: async () => true,
  });
  if ("problem" in b) throw new Error(b.problem);
}

const settings = (dir: string) =>
  JSON.parse(readFileSync(join(dir, "project.json"), "utf8")).settings;
const draftFiles = (dir: string) =>
  readdirSync(join(dir, ".kinetic", "drafts")).filter((f) => f.endsWith(".json"));

it("accepts a draft as one agent entry, and Undo Agent Change takes it back whole", {
  timeout: TEST_MS,
}, async () => {
  const dir = copyExample();
  let app: AppHarness | undefined;
  try {
    const before = settings(dir);
    await staged(dir);
    app = await launchApp({ size: [1280, 800], folder: dir });
    const a = app;
    await a.whenSettled();
    await run(a, "edit.reviewDrafts");
    await a.waitFor(`document.querySelectorAll('${rows}').length===2`);
    expect(settings(dir)).toEqual(before);
    expect(await a.ui(`[...document.querySelectorAll('${rows} input')].every(i=>i.checked)`)).toBe(
      true,
    );
    await clickOn(a, "[data-draft-accept]");
    await a.waitFor(`${entries}.length===1 && !document.querySelector('${rows}')`, accepted);
    await a.whenSettled();
    expect(settings(dir)).toMatchObject({ width: 640, height: 360 });
    expect(await a.ui(`${entries}[0].by`)).toBe("agent:Test");
    expect(draftFiles(dir)).toEqual([]);
    await run(a, "history.undoOthers");
    await a.waitFor(`${entries}[0].done===false`, undone);
    await a.whenSettled();
    expect(settings(dir)).toEqual(before);
  } finally {
    await app?.quit();
    removeTestDir(dirname(dir));
  }
});

it("accepts only the changes left on, after asking, and discards another draft untouched", {
  timeout: TEST_MS,
}, async () => {
  const dir = copyExample();
  let app: AppHarness | undefined;
  try {
    const before = settings(dir);
    await staged(dir);
    app = await launchApp({ size: [1280, 800], folder: dir });
    const a = app;
    await a.whenSettled();
    await run(a, "edit.reviewDrafts");
    await a.waitFor(`document.querySelectorAll('${rows}').length===2`);
    // the size's second change off: the first goes in alone (a later settings change can't be
    // taken once an earlier one is off, draft-review.test.ts)
    await clickOn(a, `${rows}:last-child input`);
    await a.waitFor(`!document.querySelector('${rows}:last-child input').checked`);
    // Accept waits for the review of the choice just made
    await a.waitFor("!document.querySelector('[data-draft-accept]').disabled");
    await clickOn(a, "[data-draft-accept]");
    await a.waitFor("!!document.querySelector('[data-confirm-ok]')");
    await clickOn(a, "[data-confirm-ok]");
    await a.waitFor(`${entries}.length===1`, accepted);
    await a.whenSettled();
    expect(settings(dir)).toMatchObject({ width: 640, height: before.height });
    expect(draftFiles(dir)).toEqual([]);

    // the open dialog doesn't look for new drafts: open it again
    await a.waitFor(`!document.querySelector('${rows}')`, discarded);
    await clickOn(a, "[data-dialog-close]");
    await a.waitFor("!document.querySelector('[data-drafts]')");
    await staged(dir, "r2", { width: 800, height: 450 });
    const now = settings(dir);
    await run(a, "edit.reviewDrafts");
    await a.waitFor(`document.querySelectorAll('${rows}').length===2`);
    await clickOn(a, "[data-draft-discard]");
    await a.waitFor("!!document.querySelector('[data-confirm-ok]')");
    await clickOn(a, "[data-confirm-ok]");
    await a.waitFor(`!document.querySelector('${rows}')`, discarded);
    expect(settings(dir)).toEqual(now);
    expect(await a.ui(`${entries}.length`)).toBe(1);
    expect(draftFiles(dir)).toEqual([]);
  } finally {
    await app?.quit();
    removeTestDir(dirname(dir));
  }
});

it("lists a draft Kinetic can't read and discards it by its file, with the project untouched", {
  timeout: TEST_MS,
}, async () => {
  const dir = copyExample();
  let app: AppHarness | undefined;
  try {
    const before = settings(dir);
    mkdirSync(join(dir, ".kinetic", "drafts"), { recursive: true });
    writeFileSync(join(dir, ".kinetic", "drafts", `${"a".repeat(64)}.json`), "{");
    app = await launchApp({ size: [1280, 800], folder: dir });
    const a = app;
    await a.whenSettled();
    await run(a, "edit.reviewDrafts");
    await a.waitFor("!!document.querySelector('[data-drafts] [role=tab]')");
    expect(await a.ui("document.querySelector('[data-draft-discard]').disabled")).toBe(false);
    await clickOn(a, "[data-draft-discard]");
    await a.waitFor("!!document.querySelector('[data-confirm-ok]')");
    await clickOn(a, "[data-confirm-ok]");
    await a.waitFor("!document.querySelector('[data-drafts] [role=tab]')", discarded);
    expect(draftFiles(dir)).toEqual([]);
    expect(settings(dir)).toEqual(before);
  } finally {
    await app?.quit();
    removeTestDir(dirname(dir));
  }
});
