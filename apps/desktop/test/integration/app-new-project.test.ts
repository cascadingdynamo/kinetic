/**
 * The New Project dialog in the real window (#59): it opens whole and nothing in it moves (a name
 * error, Custom, a search that finds nothing, a failed create's line); the search keys; a card
 * that leaves the list hands the focus on; Create with a name error goes to the name field and
 * makes nothing. Set KINETIC_NEWPROJECT_SHOTS=<folder> to also save the look page's screenshots
 * (2 and 30 templates, a focused card chosen and not, the name taken, at 1280x800 and 2259x1271).
 * And end to end: Create makes and opens a project, the picker at 2 and 30 templates (generated
 * ones, in the page's and main's registries), the remembered folder, a registry change while open.
 */
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { expectSamePx } from "../helpers/same-px.js";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  INPUT_WAIT_MS,
  launchApp,
  newProfileDir,
  OPEN_WAIT_MS,
  press,
  tabInto,
  typeText,
} from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";

const shots = process.env.KINETIC_NEWPROJECT_SHOTS;

let docs = "";
beforeAll(() => {
  docs = mkdtempSync(join(tmpdir(), "kinetic-newproject-docs-"));
  process.env.KINETIC_TEST_DOCUMENTS = docs;
});
afterAll(() => {
  delete process.env.KINETIC_TEST_DOCUMENTS;
  removeTestDir(docs);
});

let app: AppHarness | undefined;
/** Folders a test made for itself (its own Documents, a profile, a read-only parent). */
const temps: string[] = [];
afterEach(async () => {
  await app?.quit();
  app = undefined;
  process.env.KINETIC_TEST_DOCUMENTS = docs;
  for (const d of temps.splice(0)) removeTestDir(d);
});

/** A Documents folder of the test's own: the next launch uses it (afterEach puts the shared one back). */
function ownDocs(): string {
  const d = mkdtempSync(join(tmpdir(), "kinetic-newproject-own-"));
  temps.push(d);
  process.env.KINETIC_TEST_DOCUMENTS = d;
  return d;
}

/** Runs `fn` with the app's file steps slowed (a launch inside it is slow), then puts the setting back. */
async function withSlowIo<T>(ms: number, fn: () => Promise<T>): Promise<T> {
  const before = process.env.KINETIC_SLOW_IO;
  process.env.KINETIC_SLOW_IO = String(Math.max(ms, Number(before ?? 0)));
  try {
    return await fn();
  } finally {
    if (before === undefined) delete process.env.KINETIC_SLOW_IO;
    else process.env.KINETIC_SLOW_IO = before;
  }
}

/** Template names as long and short as real ones (the kit showcase's sample). */
const NAMES = [
  "Product reveal, vertical",
  "Title card",
  "Lower third",
  "Countdown",
  "Quote card",
  "Kinetic type",
  "Chart story",
  "Podcast clip",
  "End screen",
  "Logo sting",
  "Recipe steps",
  "Map flyover",
  "Before and after",
  "Event promo",
  "Tutorial intro",
  "Sale banner",
  "Testimonial",
  "Weather report",
  "Score update",
  "Credits roll",
  "Photo slideshow",
  "Album teaser",
  "Channel trailer",
  "Year in review",
  "Launch countdown",
  "Subscribe reminder",
  "Talking points",
  "Split screen",
];
const SHAPES = [
  [1080, 1920],
  [1920, 1080],
  [1080, 1080],
  [1080, 1350],
];

/** Adds `n` test templates to the page's registry (main does not know them). */
const ADD_TEMPLATES = (n: number) => `(() => {
  const names = ${JSON.stringify(NAMES)}, shapes = ${JSON.stringify(SHAPES)};
  for (let i = 0; i < ${n}; i++) {
    const [width, height] = shapes[i % shapes.length];
    window.__kineticTest.newProject.registerTemplate({
      id: "test.t" + (i + 1), title: { text: names[i % names.length] },
      defaultName: { text: names[i % names.length] }, defaultSize: { width, height },
      source: { kind: "generated" } });
  }
  return true;
})()`;

const DIALOG = "document.querySelector('[data-newproject]')?.closest('dialog')";
const OPEN = `!!${DIALOG}`;

/** Opens the dialog and waits for it to be shown whole and still. */
async function openDialog(a: AppHarness): Promise<void> {
  await a.ui("window.__kineticTest.newProject.open(), true");
  await a.waitFor(OPEN, { label: "the New Project dialog is open" });
  await a.waitFor(ANIMATIONS_DONE, { label: "the dialog has risen in" });
}

async function start(
  size: [number, number] = [1280, 800],
  templates = 0,
  o: { userDataDir?: string; generated?: number } = {},
): Promise<AppHarness> {
  app = await launchApp({ size, ...(o.userDataDir ? { userDataDir: o.userDataDir } : {}) });
  await app.waitFor("!!window.__kineticTest?.newProject", { label: "test hooks" });
  if (templates > 0) await app.ui(ADD_TEMPLATES(templates));
  if (o.generated) await addGenerated(app, o.generated);
  await openDialog(app);
  return app;
}

/** Adds `test.t1`… to the page's registry and main's (Create can make them). */
const addGenerated = (a: AppHarness, n: number) =>
  a.ui(`window.__kineticTest.newProject.addTemplates(${n}).then(() => true)`);

/** Clicks the middle of `selector` as a pointer would, after checking that is what it reaches. */
async function clickOn(a: AppHarness, selector: string): Promise<void> {
  const at = (await a.ui(`(() => {
    const e = document.querySelector(${JSON.stringify(selector)});
    if (!e) return null;
    const r = e.getBoundingClientRect();
    const x = r.x + r.width / 2, y = r.y + r.height / 2;
    return { x, y, hit: e.contains(document.elementFromPoint(x, y)) };
  })()`)) as { x: number; y: number; hit: boolean } | null;
  if (!at) throw new Error(`nothing to click: ${selector}`);
  if (!at.hit) throw new Error(`something covers ${selector}`);
  const zoom = await a.zoom();
  const [x, y] = [at.x * zoom, at.y * zoom];
  a.input({ type: "mouseMove", x, y });
  a.input({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
  a.input({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
}

const NO_START = "!document.querySelector('[data-start-screen]')";
const NAME_FIELD = `${DIALOG}.querySelector('[data-np-name] input')`;
const readProject = (dir: string) =>
  JSON.parse(readFileSync(join(dir, "project.json"), "utf8")) as {
    schemaVersion: number;
    settings: { width: number; height: number; fps: number };
  };

/** Waits until the project `name` is open: the start screen gone and the title says so. */
async function opened(a: AppHarness, name: string, copies = 0): Promise<void> {
  // a template that copies files (about 3 file steps each) takes that many slow-disk steps longer
  const timeoutMs = OPEN_WAIT_MS + copies * 3 * (await a.slowIoMs());
  await a.waitFor(`!${DIALOG} && ${NO_START}`, { label: `${name} is open`, timeoutMs });
  await vi.waitFor(async () => expect(await a.title()).toBe(`${name} – Kinetic`), {
    timeout: INPUT_WAIT_MS,
  });
}

/** Where every part of the dialog is (rounded page px): what must not move. */
const FRAME = `(() => {
  const d = ${DIALOG};
  const r = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return [b.x, b.y, b.width, b.height].map(Math.round).join(","); };
  return {
    sheet: r(d.querySelector('.k-dialog-sheet')),
    head: r(d.querySelector('.k-headrow')),
    cards: r(d.querySelector('.k-cardpicker')),
    size: r(d.querySelector('[data-np-size]')),
    custom: r(d.querySelector('[data-np-custom]')),
    name: r(d.querySelector('[data-np-name] input')),
    nameLine: r(d.querySelector('[data-np-name] .k-field-error--line')),
    folder: r(d.querySelector('[data-np-folder] input')),
    foot: r(d.querySelector('.k-dialog-foot')),
    said: r(d.querySelector('.k-dialogfoot-said')),
    cancel: r(d.querySelector('[data-np-cancel]')),
    create: r(d.querySelector('[data-np-create]')),
  };
})()`;
type Frame = Record<string, string | null>;
const frame = async (a: AppHarness) => (await a.ui(FRAME)) as Frame;

/** Sets a React-controlled field's text as typing would, wherever the focus is. */
const SET_FIELD = (selector: string, text: string) => `(() => {
  const input = document.querySelector(${JSON.stringify(selector)});
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  set.call(input, ${JSON.stringify(text)});
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
})()`;

const FOCUSED_CARD =
  "(() => { const e = document.activeElement; return e?.getAttribute('role') === 'radio' ? { id: e.dataset.id, stop: e.tabIndex === 0, checked: e.getAttribute('aria-checked') } : null; })()";
const STATUS = `[...${DIALOG}.querySelectorAll('[role=status]')].map((e) => e.textContent).join('|')`;

describe("New Project: nothing moves", () => {
  it("opens whole: the first frame shown is the frame it keeps", async () => {
    app = await launchApp({ size: [1280, 800] });
    await app.waitFor("!!window.__kineticTest?.newProject", { label: "test hooks" });
    // the layout at the first frame the dialog is there (offset sizes: the rise's transform aside)
    await app.ui(`(() => {
      window.__npFirst = null;
      const look = () => {
        const d = ${DIALOG};
        if (!d) return requestAnimationFrame(look);
        const s = d.querySelector('.k-dialog-sheet');
        window.__npFirst = [s.offsetWidth, s.offsetHeight, d.querySelector('.k-cardpicker').offsetHeight];
      };
      requestAnimationFrame(look);
      window.__kineticTest.newProject.open();
      return true;
    })()`);
    await app.waitFor("!!window.__npFirst", { label: "the dialog's first frame" });
    await app.waitFor(ANIMATIONS_DONE, { label: "the rise ended" });
    const later = await app.ui(
      `(() => { const d = ${DIALOG}; const s = d.querySelector('.k-dialog-sheet'); return [s.offsetWidth, s.offsetHeight, d.querySelector('.k-cardpicker').offsetHeight]; })()`,
    );
    expect(await app.ui("window.__npFirst")).toEqual(later);
    // the focus starts on the chosen card, never the close X
    expect(await app.ui(FOCUSED_CARD)).toEqual({ id: "blank", stop: true, checked: "true" });
    // filled at once: Blank chosen, named Untitled, in Documents/Kinetic
    expect(
      await app.ui(`${DIALOG}.querySelector('[role=radio][aria-checked=true]').dataset.id`),
    ).toBe("blank");
    expect(await app.ui(`${DIALOG}.querySelector('[data-np-name] input').value`)).toBe("Untitled");
    expect(await app.ui(`${DIALOG}.querySelector('[data-np-folder] input').value`)).toBe(
      join(docs, "Kinetic"),
    );
  });

  it("a name error, Custom and a size change move nothing", async () => {
    const a = await start();
    const before = await frame(a);
    await a.ui(SET_FIELD("[data-np-name] input", "a/b"));
    await a.waitFor(
      `${DIALOG}.querySelector('[data-np-name] input').getAttribute('aria-invalid') === 'true'`,
      {
        label: "the name error shows",
      },
    );
    expect(await frame(a)).toEqual(before);
    await a.ui(
      `(() => { const s = ${DIALOG}.querySelector('[data-np-size] select'); s.value = 'custom'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`,
    );
    await a.waitFor(`!${DIALOG}.querySelector('[data-np-custom]').inert`, {
      label: "Custom's fields show",
    });
    expect(await frame(a)).toEqual(before);
  });

  it("with 30 templates, a search that finds nothing keeps the box and says so", async () => {
    const a = await start([1280, 800], 28);
    expect(await a.ui(`${DIALOG}.querySelectorAll('[role=radio]').length`)).toBe(30);
    const before = await frame(a);
    await a.ui(SET_FIELD("[data-np-search] input", "zzz"));
    await a.waitFor(`!${DIALOG}.querySelector('[role=radio]')`, { label: "no card shows" });
    expect(await frame(a)).toEqual(before);
    expect(await a.ui(`${DIALOG}.querySelector('.k-cardpicker-empty').textContent`)).toBe(
      "No templates match",
    );
    await a.waitFor(`${STATUS}.includes('No templates match')`, {
      label: "the status line says no template matches",
    });
    // the choice stayed: Blank, hidden
    await a.ui(SET_FIELD("[data-np-search] input", ""));
    await a.waitFor(
      `${DIALOG}.querySelector('[role=radio][aria-checked=true]')?.dataset.id === 'blank'`,
      {
        label: "Blank still chosen",
      },
    );
    expect(await frame(a)).toEqual(before);
  });
});

describe("New Project: keys and focus", () => {
  it("Down in the search goes to the first card shown; Enter there chooses it", async () => {
    const a = await start([1280, 800], 28);
    await a.ui(`${DIALOG}.querySelector('[data-np-search] input').focus(), true`);
    typeText(a, "title");
    await a.waitFor(`${DIALOG}.querySelectorAll('[role=radio]').length === 1`, {
      label: "one card shows",
    });
    press(a, "Enter");
    await a.waitFor(
      `${DIALOG}.querySelector('[role=radio][aria-checked=true]')?.dataset.id === 'test.t2'`,
      {
        label: "Enter chose Title card",
      },
    );
    expect(await a.ui("document.activeElement.closest('[data-np-search]') !== null")).toBe(true);
    press(a, "Down");
    await a.waitFor("document.activeElement?.getAttribute('role') === 'radio'", {
      label: "Down went to the card",
    });
    expect(await a.ui(FOCUSED_CARD)).toEqual({ id: "test.t2", stop: true, checked: "true" });
  });

  it("Down from the search lands on the first card shown, not on the chosen card's Tab stop", async () => {
    const a = await start([1280, 800], 30);
    await a.ui(
      `(() => { ${DIALOG}.querySelector('[data-id="test.t5"]').click(); return true; })()`,
    );
    await a.waitFor(
      `${DIALOG}.querySelector('[role=radio][aria-checked=true]')?.dataset.id === 'test.t5'`,
      { label: "t5 chosen" },
    );
    // a query that shows several cards, t5 not first among them (Example comes before it)
    await a.ui(`${DIALOG}.querySelector('[data-np-search] input').focus(), true`);
    await a.ui(SET_FIELD("[data-np-search] input", "e"));
    await a.waitFor(`${DIALOG}.querySelectorAll('[role=radio]').length >= 2`, { label: "shown" });
    const first = await a.ui(`${DIALOG}.querySelector('[role=radio]').dataset.id`);
    expect(
      await a.ui(`[...${DIALOG}.querySelectorAll('[role=radio]')].map((e) => e.dataset.id)`),
    ).toContain("test.t5");
    expect(first).not.toBe("test.t5");
    press(a, "Down");
    await a.waitFor("document.activeElement?.getAttribute('role') === 'radio'", {
      label: "Down went to a card",
    });
    expect(await a.ui("document.activeElement.dataset.id")).toBe(first);
    press(a, "Enter");
    await a.waitFor(
      `${DIALOG}.querySelector('[role=radio][aria-checked=true]')?.dataset.id === ${JSON.stringify(first)}`,
      { label: "Enter chose the first shown" },
    );
  });

  it("a focused card that a search hides hands the focus to the first card shown", async () => {
    const a = await start([1280, 800], 28);
    // keyboard focus on the chosen card (Blank)
    await a.ui(`${DIALOG}.querySelector('[data-np-search] input').focus(), true`);
    press(a, "Down");
    await a.waitFor("document.activeElement?.getAttribute('role') === 'radio'", {
      label: "on the cards",
    });
    expect(await a.ui(FOCUSED_CARD)).toMatchObject({ id: "blank" });
    // the list changes under it (as a registry change would): Blank leaves it
    await a.ui(SET_FIELD("[data-np-search] input", "card"));
    await a.waitFor(`!${DIALOG}.querySelector('[data-id=blank]')`, { label: "Blank left" });
    await a.settle();
    expect(await a.ui(FOCUSED_CARD)).toEqual({ id: "test.t2", stop: true, checked: "false" });
    expect(await a.ui("document.activeElement.matches(':focus-visible')")).toBe(true);
  });

  it("Create with a taken name goes to the name field and makes nothing", async () => {
    mkdirSync(join(docs, "Kinetic", "Untitled"), { recursive: true });
    writeFileSync(join(docs, "Kinetic", "Untitled", "project.json"), "{}");
    const a = await start();
    expect(await a.ui(`${DIALOG}.querySelector('[data-np-name] input').value`)).toBe("Untitled 2");
    await a.ui(SET_FIELD("[data-np-name] input", "untitled"));
    await a.waitFor(
      `${DIALOG}.querySelector('[data-np-name]').textContent.includes('A folder with this name already exists.')`,
      {
        label: "the taken line",
      },
    );
    const before = await frame(a);
    const made = readdirSync(join(docs, "Kinetic"));
    await a.ui(`${DIALOG}.querySelector('[data-np-create]').focus(), true`);
    press(a, "Enter");
    await a.waitFor("document.activeElement?.closest('[data-np-name]') !== null", {
      label: "the focus went to the name",
    });
    await a.whenSettled();
    expect(readdirSync(join(docs, "Kinetic"))).toEqual(made);
    expect(await a.ui(OPEN)).toBe(true);
    expect(await frame(a)).toEqual(before);
  });
});

/* ===== The look page's screenshots (KINETIC_NEWPROJECT_SHOTS) ===== */

describe.skipIf(!shots).each([
  [1280, 800],
  [2259, 1271], // a 4K screen at the OS's 1.7 scale
] as const)("New Project screenshots at %ix%i", (width, height) => {
  const save = async (a: AppHarness, name: string) => {
    await a.settle();
    await a.waitFor(ANIMATIONS_DONE, { label: "still" });
    mkdirSync(shots as string, { recursive: true });
    writeFileSync(join(shots as string, `${name}-${width}x${height}.png`), await a.capture());
  };

  it("captures 2 templates, a focused chosen card, and the name taken", async () => {
    mkdirSync(join(docs, "Kinetic", "Untitled"), { recursive: true });
    writeFileSync(join(docs, "Kinetic", "Untitled", "project.json"), "{}");
    const a = await start([width, height]);
    await save(a, "two");
    // keyboard focus on the chosen card: Shift+Tab from the size list lands on it
    await a.ui(`${DIALOG}.querySelector('[data-np-size] select').focus(), true`);
    press(a, "Tab", ["shift"]);
    await a.waitFor("document.activeElement?.getAttribute('role') === 'radio'", { label: "card" });
    await save(a, "two-focus-chosen");
    await a.ui(SET_FIELD("[data-np-name] input", "Untitled"));
    await a.waitFor(
      `${DIALOG}.querySelector('[data-np-name] input').getAttribute('aria-invalid') === 'true'`,
      {
        label: "taken",
      },
    );
    await save(a, "two-name-taken");
  });

  it("captures 30 templates, and a search", async () => {
    const a = await start([width, height], 28);
    await save(a, "thirty");
    await a.ui(`${DIALOG}.querySelector('[data-np-search] input').focus(), true`);
    typeText(a, "co");
    await a.waitFor(`${DIALOG}.querySelectorAll('[role=radio]').length < 30`, {
      label: "filtered",
    });
    await save(a, "thirty-search");
    // the chosen card (Blank) hidden: the first card shown is the Tab stop, focused, not chosen
    await a.ui(SET_FIELD("[data-np-search] input", "card"));
    await a.waitFor(`!${DIALOG}.querySelector('[data-id=blank]')`, { label: "Blank hidden" });
    await tabInto(a, ".k-cardpicker");
    await save(a, "thirty-focus-unchosen");
    await a.ui(`${DIALOG}.querySelector('[data-np-search] input').focus(), true`);
    await a.ui(SET_FIELD("[data-np-search] input", "zzz"));
    await a.waitFor(`!${DIALOG}.querySelector('[role=radio]')`, { label: "none" });
    await save(a, "thirty-none");
  });

  it("captures Settings on the shared layout", async () => {
    app = await launchApp({ size: [width, height] });
    await app.waitFor("!!window.__kineticTest?.openSettings", { label: "test hooks" });
    await app.ui("window.__kineticTest.openSettings({}), true");
    await app.waitFor("!!document.querySelector('[data-settings]')", { label: "Settings open" });
    await save(app, "settings");
  });
});

describe("New Project: while it creates", () => {
  it("holds the dialog (Ctrl+, leaves it open) and a double click makes one project", async () => {
    const a = await withSlowIo(150, () => start());
    await a.ui(SET_FIELD("[data-np-name] input", "Held"));
    await a.ui(
      "(() => { const b = document.querySelector('[data-np-create]'); b.click(); b.click(); return true; })()",
    );
    // the create is slow: the settings shortcut can't replace the dialog under it
    press(a, ",", ["control"]);
    press(a, "n", ["control"]);
    await a.settle();
    expect(await a.ui(OPEN)).toBe(true);
    expect(await a.ui("!!document.querySelector('[data-start-screen]')")).toBe(true);
    await a.waitFor(`!${DIALOG}`, { label: "the dialog closed once the project opened" });
    await a.waitFor("!document.querySelector('[data-start-screen]')", {
      label: "the project is open",
    });
    expect(readdirSync(join(docs, "Kinetic")).filter((n) => n.startsWith("Held"))).toEqual([
      "Held",
    ]);
  });
});

/* ===== End to end: make a project from the dialog and open it ===== */

const CARDS = `[...${DIALOG}.querySelectorAll('[role=radio]')]`;
const CARD_IDS = `${CARDS}.map((e) => e.dataset.id)`;
const CHOSEN = `${DIALOG}.querySelector('[role=radio][aria-checked=true]')?.dataset.id`;
const BOX = `${DIALOG}.querySelector('.k-cardpicker')`;
const SEARCH = `${DIALOG}.querySelector('[data-np-search] input')`;
const stateOf = (a: AppHarness) =>
  a.ui("window.kinetic.state.get()") as Promise<{
    recent: string[];
    lastNewProjectParent?: string;
  }>;

describe("New Project: make and open", () => {
  it("Ctrl+N on the start screen: Blank, Untitled, Documents/Kinetic; Create opens a v2 1920x1080 project", async () => {
    const own = ownDocs();
    app = await launchApp({ size: [1280, 800] });
    const a = app;
    await a.waitFor("!!document.querySelector('[data-start-screen]')", { label: "start screen" });
    press(a, "n", ["control"]);
    await a.waitFor(OPEN, { label: "Ctrl+N opened the dialog" });
    await a.waitFor(ANIMATIONS_DONE, { label: "the dialog has risen in" });
    expect(await a.ui(CHOSEN)).toBe("blank");
    expect(await a.ui(`${NAME_FIELD}.value`)).toBe("Untitled");
    expect(await a.ui(`${DIALOG}.querySelector('[data-np-folder] input').value`)).toBe(
      join(own, "Kinetic"),
    );
    await clickOn(a, "[data-np-create]");
    await opened(a, "Untitled");
    const dir = join(own, "Kinetic", "Untitled");
    await a.whenSettled();
    expect((await stateOf(a)).recent[0]).toBe(dir);
    const project = readProject(dir);
    expect(project.schemaVersion).toBe(2);
    expect(project.settings).toMatchObject({ width: 1920, height: 1080, fps: 30 });
  });

  it("Example at 1080 x 1080 opens and renders a first frame at that size", async () => {
    const own = ownDocs();
    const a = await start();
    await clickOn(a, "[data-id=example]");
    await a.waitFor(`${CHOSEN} === 'example'`, { label: "Example chosen" });
    await a.ui(`(() => {
      const s = ${DIALOG}.querySelector('[data-np-size] select');
      const i = [...s.options].find((o) => o.textContent.startsWith('1080 × 1080'));
      s.value = i.value;
      s.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    await a.waitFor(`${NAME_FIELD}.value === 'Example'`, { label: "named Example" });
    await clickOn(a, "[data-np-create]");
    await opened(a, "Example", 20);
    await a.whenSettled();
    expect(readProject(join(own, "Kinetic", "Example")).settings).toMatchObject({
      width: 1080,
      height: 1080,
    });
    await a.waitFor("!!window.__kineticPreview.load()", { label: "the project is loaded" });
    expect(
      await a.ui(`(async () => {
        const { PreviewWorker, load } = window.__kineticPreview;
        const pw = new PreviewWorker({});
        await pw.load(load());
        const { bitmap } = await pw.frame(0);
        const size = [bitmap.width, bitmap.height];
        pw.dispose();
        return size;
      })()`),
    ).toEqual([1080, 1080]);
  });

  it("with Untitled taken the name is Untitled 2; typing Untitled shows the error and the dialog keeps its size", async () => {
    const own = ownDocs();
    const a = await start();
    await clickOn(a, "[data-np-create]");
    await opened(a, "Untitled");
    await a.ui("window.__kineticTest.newProject.open(), true");
    await a.waitFor(OPEN, { label: "the dialog is open again" });
    await a.waitFor(ANIMATIONS_DONE, { label: "the dialog has risen in" });
    await a.waitFor(`${NAME_FIELD}.value === 'Untitled 2'`, { label: "the next free name" });
    const before = await frame(a);
    await a.ui(SET_FIELD("[data-np-name] input", "Untitled"));
    await a.waitFor(
      `${DIALOG}.querySelector('[data-np-name]').textContent.includes('A folder with this name already exists.')`,
      { label: "the taken error" },
    );
    expect(await frame(a)).toEqual(before);
    expect(readdirSync(join(own, "Kinetic"))).toEqual(["Untitled"]);
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    // Windows ignores a folder's read-only mode for the files inside it, and root ignores it everywhere
    "a read-only parent: Create fails in the dialog and leaves no folder",
    async () => {
      ownDocs();
      const ro = mkdtempSync(join(tmpdir(), "kinetic-newproject-ro-"));
      temps.push(ro);
      const a = await start();
      await a.ui(`${DIALOG}.querySelector('[data-np-folder] input').focus(), true`);
      await a.ui(SET_FIELD("[data-np-folder] input", ro));
      press(a, "Enter");
      await a.whenSettled();
      chmodSync(ro, 0o555);
      try {
        await clickOn(a, "[data-np-create]");
        await a.waitFor(
          `${DIALOG}.querySelector('.k-dialogfoot-said')?.textContent.includes("Couldn't make the project's folder.")`,
          { label: "the failure shows in the dialog" },
        );
        expect(await a.ui(OPEN)).toBe(true);
        expect(readdirSync(ro)).toEqual([]);
      } finally {
        chmodSync(ro, 0o755);
      }
    },
  );

  it("two Enters on Create make one project", async () => {
    const own = ownDocs();
    const a = await withSlowIo(150, () => start());
    await a.ui(`${DIALOG}.querySelector('[data-np-create]').focus(), true`);
    press(a, "Enter");
    press(a, "Enter");
    await opened(a, "Untitled");
    await a.whenSettled();
    expect(readdirSync(join(own, "Kinetic"))).toEqual(["Untitled"]);
  });

  it("remembers the folder: the next dialog and the next launch show it", async () => {
    ownDocs();
    const chosen = mkdtempSync(join(tmpdir(), "kinetic-newproject-chosen-"));
    temps.push(chosen);
    const userDataDir = newProfileDir();
    temps.push(userDataDir);
    const a = await start([1280, 800], 0, { userDataDir });
    await a.ui(`${DIALOG}.querySelector('[data-np-folder] input').focus(), true`);
    await a.ui(SET_FIELD("[data-np-folder] input", chosen));
    press(a, "Enter");
    await a.whenSettled();
    await clickOn(a, "[data-np-create]");
    await opened(a, "Untitled");
    await a.whenSettled();
    expect((await stateOf(a)).lastNewProjectParent).toBe(chosen);
    press(a, "n", ["control"]);
    await a.waitFor(OPEN, { label: "Ctrl+N opened the dialog again" });
    await a.waitFor(ANIMATIONS_DONE, { label: "the dialog has risen in" });
    expect(await a.ui(`${DIALOG}.querySelector('[data-np-folder] input').value`)).toBe(chosen);
    await a.quit();
    app = undefined;
    const b = await launchApp({ size: [1280, 800], userDataDir });
    app = b;
    await b.waitFor("!!window.__kineticTest?.newProject", { label: "test hooks" });
    await openDialog(b);
    expect(await b.ui(`${DIALOG}.querySelector('[data-np-folder] input').value`)).toBe(chosen);
  });
});

describe("New Project: the picker scales", () => {
  it("2 templates: one row, no search, the header row one control tall", async () => {
    const a = await start();
    expect(await a.ui(CARD_IDS)).toEqual(["blank", "example"]);
    expect(
      await a.ui(`new Set(${CARDS}.map((e) => Math.round(e.getBoundingClientRect().top))).size`),
    ).toBe(1);
    expect(await a.ui(`!${SEARCH}`)).toBe(true);
    const heights = (await a.ui(`[
      ${DIALOG}.querySelector('.k-headrow').getBoundingClientRect().height,
      ${DIALOG}.querySelector('[data-np-create]').getBoundingClientRect().height,
    ]`)) as [number, number];
    expectSamePx(heights[0], heights[1], "header row vs one control");
  });

  it("30 templates: 2.5 rows that scroll, search shown, and the dialog never changes size", async () => {
    const a = await start([1280, 800], 0, { generated: 28 });
    expect(await a.ui(`${CARDS}.length`)).toBe(30);
    expect(await a.ui(`!!${SEARCH}`)).toBe(true);
    const m = (await a.ui(`(() => {
      const box = ${BOX}, cards = ${CARDS};
      const top = (e) => e.getBoundingClientRect().top;
      const h = cards[0].getBoundingClientRect().height;
      const gap = top(cards[3]) - top(cards[0]) - h;
      return { client: box.clientHeight, scroll: box.scrollHeight, rows: (box.clientHeight - 2 * gap) / h };
    })()`)) as {
      client: number;
      scroll: number;
      rows: number;
    };
    expectSamePx(m.rows, 2.5, "rows shown");
    expect(m.scroll).toBeGreaterThan(m.client);
    const before = await frame(a);
    await a.ui(`${SEARCH}.focus(), true`);
    typeText(a, "t1");
    await a.waitFor(`${CARDS}.length > 0 && ${CARDS}.length < 30`, { label: "fewer cards" });
    expect(await frame(a)).toEqual(before);
    await a.ui(SET_FIELD("[data-np-search] input", ""));
    await a.waitFor(`${CARDS}.length === 30`, { label: "all cards again" });
    expect(await frame(a)).toEqual(before);
    await a.ui(`(() => { const b = ${BOX}; b.scrollTop = b.scrollHeight; return true; })()`);
    await a.waitFor(`${BOX}.scrollTop > 0`, { label: "scrolled to the end" });
    expect(await frame(a)).toEqual(before);
    await a.ui(SET_FIELD("[data-np-search] input", "zzz"));
    await a.waitFor(`${CARDS}.length === 0`, { label: "empty" });
    expect(await a.ui(`${DIALOG}.querySelector('.k-cardpicker-empty').textContent`)).toBe(
      "No templates match",
    );
    expect(await frame(a)).toEqual(before);
  });

  it("30 templates: Down x9 reaches row 10 in view; Right wraps to the next row; End then Create makes t28", async () => {
    const own = ownDocs();
    const a = await start([1280, 800], 0, { generated: 28 });
    const ids = (await a.ui(CARD_IDS)) as string[];
    await a.ui(`${DIALOG}.querySelector('[data-id=blank]').focus(), true`);
    for (let row = 1; row <= 9; row++) {
      press(a, "Down");
      await a.waitFor(`${CHOSEN} === ${JSON.stringify(ids[row * 3])}`, { label: `row ${row + 1}` });
    }
    expect(
      await a.ui(`(() => {
        const b = ${BOX}.getBoundingClientRect(), c = document.activeElement.getBoundingClientRect();
        return document.activeElement.dataset.id === ${JSON.stringify(ids[27])} && c.top >= b.top - 0.5 && c.bottom <= b.bottom + 0.5;
      })()`),
    ).toBe(true);
    // the end of a row goes on to the next row's first card
    await a.ui(`${DIALOG}.querySelector('[data-id="${ids[2]}"]').focus(), true`);
    press(a, "Right");
    await a.waitFor(`${CHOSEN} === ${JSON.stringify(ids[3])}`, { label: "next row, first card" });
    press(a, "End");
    await a.waitFor(`${CHOSEN} === 'test.t28'`, { label: "End chose the last card" });
    await clickOn(a, "[data-np-create]");
    await opened(a, "Template 28");
    await a.whenSettled();
    expect(readProject(join(own, "Kinetic", "Template 28")).settings).toMatchObject({
      width: 1080,
      height: 1350,
    });
  });

  it("30 templates: Down in the search goes to the first card shown; Enter after typing t2 chooses it and the choice sticks", async () => {
    const a = await start([1280, 800], 0, { generated: 28 });
    await a.ui(`${SEARCH}.focus(), true`);
    typeText(a, "t2");
    await a.waitFor(`${CARDS}.length > 0 && ${CARDS}.length < 30`, { label: "filtered" });
    press(a, "Down");
    await a.waitFor("document.activeElement?.getAttribute('role') === 'radio'", {
      label: "Down went to a card",
    });
    expect(await a.ui("document.activeElement.dataset.id")).toBe("test.t2");
    await a.ui(`${SEARCH}.focus(), true`);
    press(a, "Enter");
    await a.waitFor(`${CHOSEN} === 'test.t2'`, { label: "Enter chose the first shown" });
    await a.ui(SET_FIELD("[data-np-search] input", ""));
    await a.waitFor(`${CARDS}.length === 30`, { label: "all cards again" });
    expect(await a.ui(CHOSEN)).toBe("test.t2");
  });

  it("a template added while the dialog is open adds a card and moves nothing (the search field waits for the next opening)", async () => {
    const a = await start([1280, 800], 0, { generated: 4 });
    expect(await a.ui(`${CARDS}.length`)).toBe(6);
    expect(await a.ui(`!${SEARCH}`)).toBe(true);
    const before = await frame(a);
    await addGenerated(a, 1);
    await a.waitFor(`${CARDS}.length === 7`, { label: "the new card shows" });
    await a.settle();
    expect(await a.ui(`!${SEARCH}`)).toBe(true);
    expect(await frame(a)).toEqual(before);
  });
});
