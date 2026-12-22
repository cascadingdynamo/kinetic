/** Reviewing an agent's draft in the real window (#401): accepted as one History entry on the
    others track, taken back by Undo Agent Change; or discarded, with the project left alone. */
import { mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { createOperationContext, type OperationCall } from "@kinetic/project";
import { expect, it } from "vitest";
import { readDraftView } from "../../src/main/draft-view.js";
import { copyExample } from "../helpers/example.js";
import { INTEGRATION_TIMEOUT_MS, slowWritesMs } from "../helpers/test-timeouts.js";
import {
  type AppHarness,
  clickOn,
  FRAMES_WAIT_MS,
  INPUT_WAIT_MS,
  launchApp,
  press,
  tabInto,
} from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";
import { realExtraWindows } from "./extra-windows.js";

/** What the slow-disk mode adds, as project writes (`slowWritesMs`): an accept takes 145 file steps
    (its review again, the marks beside the draft, the write) and a discard 64, where a plain write
    takes about 24. A whole test makes fewer than 336. */
const slow = Number(process.env.KINETIC_SLOW_IO || 0);
const TEST_MS = INTEGRATION_TIMEOUT_MS + slowWritesMs(14, slow);
const accepted = { timeoutMs: INPUT_WAIT_MS + slowWritesMs(7, slow) };
/** Two drafts listed and one reviewed take 37 file steps, and the same again when the project's
    reload comes meanwhile. */
const reviewed = { timeoutMs: INPUT_WAIT_MS + slowWritesMs(3, slow) };
const undone = { timeoutMs: INPUT_WAIT_MS + slowWritesMs(2, slow) };
const discarded = { timeoutMs: INPUT_WAIT_MS + slowWritesMs(4, slow) };

/** Set to a folder to also save pictures of the status bar's count there. */
const SHOTS = process.env.KINETIC_SHOTS_DIR;

const rows = "[data-drafts] .k-drafts-row";
const entries = "window.__kineticTest.history.entries()";
const run = (app: AppHarness, id: string) =>
  app.ui(`window.__kineticTest.api.runCommand(${JSON.stringify(id)}).then(()=>0)`);

/** Waits for the review's two rows; a timeout says what the page and main had instead. */
const twoRows = (a: AppHarness) =>
  a
    .waitFor(`document.querySelectorAll('${rows}').length===2`, { ...reviewed, label: "two rows" })
    .catch(async (e: Error): Promise<never> => {
      const page = await a
        .ui(`(() => {
          const d = document.querySelector('[data-drafts]');
          window.__draftsNow = undefined;
          window.kinetic.project.drafts().catch(String).then((r) => { window.__draftsNow = r; });
          return JSON.stringify({
            dialog: !!d,
            text: d?.innerText,
            error: document.querySelector('[data-draft-error]')?.dataset.draftError,
            tabs: d && [...d.querySelectorAll('[role=tab]')].map((x) => x.innerText),
          });
        })()`)
        .catch(String);
      // main may be what doesn't answer: the page's part is said anyway
      const main = await a
        .waitFor("window.__draftsNow !== undefined", { label: "main's drafts:list" })
        .then(() => a.ui("JSON.stringify(window.__draftsNow)"))
        .catch(String);
      throw new Error(`${e.message}\npage: ${page}\nmain: ${main}`, { cause: e });
    });

/** The project's size as two changes. It must differ from the project's: a draft with nothing to
    change isn't stored. */
const sized = (width: number, height: number): OperationCall[] => [
  { type: "updateSettings", payload: { width } },
  { type: "updateSettings", payload: { height } },
];
/** A draft of `calls`, each staged on its own, as an agent's edits arrive. */
async function staged(dir: string, id = "r1", calls = sized(640, 360)) {
  const key = { agent: "Test", id };
  const ctx = createOperationContext();
  let revision: string | null = null;
  for (const call of calls) {
    const view = await readDraftView(dir, key, revision, ctx);
    const r = await view.stage([call], { allowed: async () => true });
    if ("problem" in r) throw new Error(r.problem);
    if (!r.revision) throw new Error("not staged");
    revision = r.revision;
  }
}

/** The size and an FNV hash of the pixels on a canvas. */
const pixels = (app: AppHarness, canvas: string) =>
  app.ui(`(() => {
  const from = document.querySelector(${JSON.stringify(canvas)});
  const c = document.createElement("canvas");
  c.width = from.width; c.height = from.height;
  const ctx = c.getContext("2d");
  ctx.drawImage(from, 0, 0);
  const d = new Uint32Array(ctx.getImageData(0, 0, c.width, c.height).data.buffer);
  let h = 2166136261;
  for (let i = 0; i < d.length; i++) { h ^= d[i]; h = Math.imul(h, 16777619) >>> 0; }
  return [c.width, c.height, h].join();
})()`);
const picture = "[data-draft-picture] canvas";
const drawn = (what: string) => `!!document.querySelector('[data-draft-picture="${what}"]')`;
/** Every file of the project folder but Kinetic's own working files, with its bytes. */
const projectFiles = (dir: string) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => join(f.parentPath, f.name))
    .filter((f) => !relative(dir, f).startsWith(".kinetic") || f.includes("drafts"))
    .sort()
    .map((f) => [relative(dir, f), readFileSync(f, "base64")]);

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
    await twoRows(a);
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
    await twoRows(a);
    // with the first off, the second can't go in: its button turns the first on, the focus there
    await clickOn(a, `${rows}:first-child input`);
    await a.waitFor(`!!document.querySelector('${rows}:last-child [data-draft-include]')`);
    const second = `document.querySelector('${rows}:last-child input')`;
    expect(await a.ui(`${second}.getAttribute('aria-disabled')`)).toBe("true");
    await clickOn(a, "[data-draft-include]");
    await a.waitFor(`[...document.querySelectorAll('${rows} input')].every(i=>i.checked)`);
    expect(await a.ui(`document.activeElement===document.querySelector('${rows} input')`)).toBe(
      true,
    );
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
    await staged(dir, "r2", sized(800, 450));
    const now = settings(dir);
    await run(a, "edit.reviewDrafts");
    await twoRows(a);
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

it("draws the draft as Accept writes it, at the Preview's frame, and leaves the project alone", {
  timeout: TEST_MS,
}, async () => {
  const dir = copyExample();
  let app: AppHarness | undefined;
  try {
    await staged(dir);
    // the app's smallest size: the switch, Play and the changes must all be reachable
    app = await launchApp({ size: [840, 480], folder: dir });
    const a = app;
    await a.whenSettled();
    await a.ui("(window.__kineticPreview.store.getState().setFrame(12), 0)");
    await a.whenSettled();
    const before = projectFiles(dir);
    const preview = await pixels(a, "[data-preview-canvas]");
    await run(a, "edit.reviewDrafts");
    await a.waitFor(drawn("draft:12"), { timeoutMs: FRAMES_WAIT_MS });
    const draft = await pixels(a, picture);
    expect(draft).not.toBe(preview);
    await clickOn(a, "[data-draft-picture] [data-value=current]");
    await a.waitFor(drawn("current:12"), { timeoutMs: FRAMES_WAIT_MS });
    expect(await pixels(a, picture)).toBe(preview);
    // Play is the picture's own: the Preview stays on its frame
    await clickOn(a, "[data-draft-play]");
    await a.waitFor(
      "Number(document.querySelector('[data-draft-picture]').dataset.draftPicture.split(':')[1])>12",
      { timeoutMs: FRAMES_WAIT_MS },
    );
    expect(await a.ui("window.__kineticPreview.store.getState().playback.frame")).toBe(12);
    expect(projectFiles(dir)).toEqual(before);
    await clickOn(a, "[data-draft-accept]");
    await a.waitFor(`${entries}.length===1`, accepted);
    await clickOn(a, "[data-dialog-close]");
    await a.whenSettled();
    expect(await pixels(a, "[data-preview-canvas]")).toBe(draft);
  } finally {
    await app?.quit();
    removeTestDir(dirname(dir));
  }
});

it("closes on Escape with the picture's ruler focused, and undoes nothing on Ctrl+Z", {
  timeout: TEST_MS,
}, async () => {
  const dir = copyExample();
  let app: AppHarness | undefined;
  try {
    await staged(dir);
    app = await launchApp({ size: [1280, 800], folder: dir });
    const a = app;
    await a.whenSettled();
    // the creator's own step, which Ctrl+Z would take back
    await a.ui(
      '(window.__kineticTest.history.applyBatch([{type:"updateSettings",payload:{fps:24}}], {by:"you"}), 0)',
    );
    await a.waitFor(`${entries}.length===1`, undone);
    await a.whenSettled();
    await run(a, "edit.reviewDrafts");
    await a.waitFor("!!document.querySelector('[data-draft-picture^=draft]')", {
      timeoutMs: FRAMES_WAIT_MS,
    });
    await a.ui("(document.querySelector('[data-draft-picture] [role=slider]').focus(), 0)");
    const at = await a.ui("document.activeElement.getAttribute('aria-valuenow')");
    press(a, "Z", ["control"]);
    // a later key that does act shows that the shortcut was handled before it
    press(a, "ArrowRight");
    await a.waitFor(`document.activeElement.getAttribute('aria-valuenow')!=="${at}"`);
    expect(await a.ui(`${entries}[0].done`)).toBe(true);
    press(a, "Escape");
    await a.waitFor("!document.querySelector('[data-drafts]')");
    expect(settings(dir)).toMatchObject({ fps: 24 });
    expect(draftFiles(dir)).toHaveLength(1);
  } finally {
    await app?.quit();
    removeTestDir(dirname(dir));
  }
});

it("plays, steps and jumps in the picture by the app's keys, with the Preview and the files as they were", {
  timeout: TEST_MS,
}, async () => {
  const dir = copyExample();
  let app: AppHarness | undefined;
  try {
    await staged(dir);
    app = await launchApp({ size: [1280, 800], folder: dir });
    const a = app;
    await a.whenSettled();
    await a.ui("(window.__kineticPreview.store.getState().setFrame(12), 0)");
    await a.whenSettled();
    const before = projectFiles(dir);
    await run(a, "edit.reviewDrafts");
    const drawn = (at: string) =>
      a.waitFor(
        `document.querySelector('[data-draft-picture]')?.dataset.draftPicture===${JSON.stringify(at)}`,
        {
          timeoutMs: FRAMES_WAIT_MS,
        },
      );
    await drawn("draft:12");
    // the dialog itself: no control that has keys of its own
    await a.ui("(document.querySelector('dialog[open]').focus(), 0)");
    press(a, "ArrowRight");
    await drawn("draft:13");
    press(a, "Home");
    await drawn("draft:0");
    press(a, "Space");
    await a.waitFor(
      "Number(document.querySelector('[data-draft-picture]').dataset.draftPicture.split(':')[1])>2",
      { timeoutMs: FRAMES_WAIT_MS },
    );
    press(a, "Enter");
    await drawn("draft:0");
    // off: the palette would take the review's place
    press(a, "K", ["control"]);
    press(a, "ArrowRight");
    await drawn("draft:1");
    expect(await a.ui("!!document.querySelector('[data-palette] input')")).toBe(false);
    const playback = "window.__kineticPreview.store.getState().playback";
    expect(await a.ui(`[${playback}.frame, ${playback}.playing]`)).toEqual([12, false]);
    expect(projectFiles(dir)).toEqual(before);
    press(a, "Escape");
    await a.waitFor("!document.querySelector('[data-drafts]')");
    // where the keyboard went back to, named if the key doesn't reach the Preview
    const at = await a.ui("document.activeElement?.outerHTML.slice(0, 160) ?? 'nothing'");
    press(a, "ArrowRight");
    await a.waitFor(`${playback}.frame===13`, { label: `the Preview at frame 13, focus on ${at}` });
  } finally {
    await app?.quit();
    removeTestDir(dirname(dir));
  }
});

it("steps the picture by the keys after a click on a choice, which only the keyboard's focus changes by them", {
  timeout: TEST_MS,
}, async () => {
  const dir = copyExample();
  let app: AppHarness | undefined;
  try {
    // a clip's value, which the creator changes too: a choice between theirs and the agent's (a
    // setting both changed is blocked, not a choice)
    const caption = (value: string) => ({
      type: "setProp",
      payload: { clip: "cap1", path: ["props", "text"], value },
    });
    await staged(dir, "r1", [caption("Draft")]);
    app = await launchApp({ size: [1280, 800], folder: dir });
    const a = app;
    await a.whenSettled();
    await a.ui(
      `(window.__kineticTest.history.applyBatch([${JSON.stringify(caption("Mine"))}], {by:"you"}), 0)`,
    );
    await a.waitFor(`${entries}.length===1`, undone);
    await a.ui("(window.__kineticPreview.store.getState().setFrame(12), 0)");
    await a.whenSettled();
    await run(a, "edit.reviewDrafts");
    const shows = (at: string) => a.waitFor(drawn(at), { timeoutMs: FRAMES_WAIT_MS });
    const chosen = (value: string) =>
      `document.querySelector('${rows} [data-value=${value}]')?.getAttribute('aria-checked')==='true'`;
    await shows("draft:12");
    await a.waitFor(chosen("yours"));

    await clickOn(a, `${rows} [data-value=agents]`);
    await a.waitFor(chosen("agents"));
    press(a, "ArrowRight");
    await shows("draft:13");
    press(a, "ArrowLeft");
    await shows("draft:12");
    press(a, "Home");
    await shows("draft:0");
    expect(await a.ui(chosen("agents"))).toBe(true);

    await clickOn(a, "[data-draft-picture] [data-value=current]");
    await shows("current:0");
    press(a, "ArrowRight");
    await shows("current:1");

    await clickOn(a, "[data-drafts] [role=tab]");
    press(a, "ArrowRight");
    await shows("current:2");
    press(a, "Home");
    await shows("current:0");

    // reached by Tab, the choice has its arrows, and the picture stays where it is
    await tabInto(a, `${rows} [role=radiogroup]`);
    press(a, "ArrowLeft");
    await a.waitFor(chosen("yours"));
    await shows("current:0");
  } finally {
    await app?.quit();
    removeTestDir(dirname(dir));
  }
});

it("opened by keyboard, plays on Space with the focus on the changes, and gives the focus back", {
  timeout: TEST_MS,
}, async () => {
  const dir = copyExample();
  let app: AppHarness | undefined;
  try {
    await staged(dir);
    app = await launchApp({ size: [1280, 800], folder: dir });
    const a = app;
    await a.whenSettled();
    const opener = '[data-command="playback.toggle"]';
    await tabInto(a, opener);
    await run(a, "edit.reviewDrafts");
    await a.waitFor("!!document.querySelector('[data-draft-picture^=draft]')", {
      timeoutMs: FRAMES_WAIT_MS,
    });
    expect(await a.ui("document.activeElement.matches('dialog[open] [role=tabpanel]')")).toBe(true);
    press(a, "Space");
    await a.waitFor(
      "Number(document.querySelector('[data-draft-picture]')?.dataset.draftPicture.split(':')[1])>2",
      { timeoutMs: FRAMES_WAIT_MS },
    );
    press(a, "Tab");
    await a.waitFor(`document.activeElement.matches('${rows}:first-child input')`);
    press(a, "Escape");
    await a.waitFor("!document.querySelector('[data-drafts]')");
    await a.waitFor(`document.activeElement.matches('${opener}')`);
    expect(draftFiles(dir)).toHaveLength(1);
  } finally {
    await app?.quit();
    removeTestDir(dirname(dir));
  }
});

it.skipIf(!realExtraWindows())(
  "steps the Preview from another window while the review is open, and undoes nothing there",
  { timeout: TEST_MS },
  async () => {
    const dir = copyExample();
    let app: AppHarness | undefined;
    try {
      await staged(dir);
      app = await launchApp({ size: [1280, 800], folder: dir });
      const a = app;
      await a.whenSettled();
      await a.ui(
        '(window.__kineticTest.history.applyBatch([{type:"updateSettings",payload:{fps:24}}], {by:"you"}), 0)',
      );
      await a.waitFor(`${entries}.length===1`, undone);
      await a.whenSettled();
      await run(a, "edit.reviewDrafts");
      await a.waitFor("!!document.querySelector('[data-draft-picture^=draft]')", {
        timeoutMs: FRAMES_WAIT_MS,
      });
      expect(await a.ui('window.__kineticWindows.openBlank("test.one", {})')).toBe(true);
      const w = a.win("test.one");
      // the window is there before its shortcuts are
      await a.waitFor('window.__kineticWindows.mounted("test.one")');
      // raw-key: a lone Shift sent to the extra window focuses it, as the user's click would
      await w.input({ type: "keyDown", keyCode: "Shift" });
      await w.input({ type: "keyUp", keyCode: "Shift" });
      await a.waitFor('window.__kineticWindows.current() === "test.one"');
      const frame = "window.__kineticPreview.store.getState().playback.frame";
      const at = Number(await a.ui(frame));
      press(w, "Z", ["control"]);
      // a later key that does act shows that the shortcut was handled before it
      press(w, "ArrowRight");
      await a.waitFor(`${frame}===${at + 1}`);
      expect(await a.ui(`${entries}[0].done`)).toBe(true);
      expect(await a.ui("!!document.querySelector('[data-drafts]')")).toBe(true);
    } finally {
      await app?.quit();
      removeTestDir(dirname(dir));
    }
  },
);

it("counts the drafts that wait in the status bar as they come and go, and a click reviews them", {
  timeout: TEST_MS,
}, async () => {
  const dir = copyExample();
  let app: AppHarness | undefined;
  const item = "[data-status=drafts]";
  const box = `(() => {
    const r = document.querySelector('${item}').getBoundingClientRect();
    return [r.left, r.width].join();
  })()`;
  const counts = (a: AppHarness, n: number, wait = accepted) =>
    a.waitFor(`document.querySelector('${item}').dataset.count==='${n}'`, {
      ...wait,
      label: `${n} waiting`,
    });
  const heard = (a: AppHarness, words: string) =>
    a.waitFor(
      `document.querySelector('${item} [role=status]').textContent===${JSON.stringify(words)}`,
    );
  const shot = async (a: AppHarness, name: string) => {
    if (SHOTS) writeFileSync(join(SHOTS, `draft-badge-${name}.png`), await a.capture());
  };
  try {
    // none, and the first one makes the drafts folder while the window is open
    app = await launchApp({ size: [1280, 800], folder: dir });
    const a = app;
    await a.whenSettled();
    await counts(a, 0);
    const empty = await a.ui(box);
    await shot(a, "none");
    const reads = "window.__kineticPreview.store.getState().reads";
    const read = await a.ui(reads);
    await staged(dir);
    await counts(a, 1);
    await heard(a, "1 agent draft to review");
    expect(await a.ui(`document.querySelector('${item} button').ariaLabel`)).toBe(
      "1 agent draft to review",
    );
    expect(await a.ui(box)).toBe(empty);
    expect(await a.ui("!!document.querySelector('[data-drafts]')")).toBe(false);
    await shot(a, "one");
    await staged(dir, "r2", sized(800, 450));
    // one Kinetic can't read needs the creator too
    writeFileSync(join(dir, ".kinetic", "drafts", `${"a".repeat(64)}.json`), "{");
    await counts(a, 3);
    await heard(a, "3 agent drafts to review");
    expect(await a.ui(box)).toBe(empty);
    // no draft made the project load again
    expect(await a.ui(reads)).toBe(read);
    // gone by another hand
    unlinkSync(join(dir, ".kinetic", "drafts", `${"a".repeat(64)}.json`));
    await counts(a, 2);
    await heard(a, "");

    await clickOn(a, `${item} button`);
    await twoRows(a);
    await clickOn(a, "[data-draft-accept]");
    await counts(a, 1);
    await a.waitFor(`!document.querySelector('${rows}')`, accepted);
    await clickOn(a, "[data-drafts] [role=tab]");
    await twoRows(a);
    await clickOn(a, "[data-draft-discard]");
    await a.waitFor("!!document.querySelector('[data-confirm-ok]')");
    await clickOn(a, "[data-confirm-ok]");
    await counts(a, 0, discarded);
    // the count can go before the discard has ended, and until then Close is off
    await a.waitFor(`!document.querySelector('${rows}')`, discarded);
    // the badge that opened the review is gone: the keyboard isn't left on nothing
    await clickOn(a, "[data-dialog-close]");
    await a.waitFor(
      "!document.querySelector('[data-drafts]') && document.activeElement!==document.body",
    );
    expect(await a.ui(box)).toBe(empty);
  } finally {
    await app?.quit();
    removeTestDir(dirname(dir));
  }
});

it("counts the drafts that waited as a project opens, and none of it once another one is open", {
  timeout: TEST_MS,
}, async () => {
  const [dir, other] = [copyExample(), copyExample()];
  let app: AppHarness | undefined;
  const counts = (a: AppHarness, n: number) =>
    a.waitFor(`document.querySelector('[data-status=drafts]').dataset.count==='${n}'`);
  try {
    await staged(dir);
    app = await launchApp({ size: [1280, 800], folder: dir });
    const a = app;
    await a.whenSettled();
    await counts(a, 1);
    await a.ui(`window.kinetic.project.open(${JSON.stringify(other)}).then(()=>0)`);
    await counts(a, 0);
    await a.ui(`window.kinetic.project.open(${JSON.stringify(dir)}).then(()=>0)`);
    await counts(a, 1);
  } finally {
    await app?.quit();
    removeTestDir(dirname(dir));
    removeTestDir(dirname(other));
  }
});
