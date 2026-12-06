/**
 * The New Project dialog in the real window (#59): it opens whole and nothing in it moves (a name
 * error, Custom, a search that finds nothing, a failed create's line); the search keys; a card
 * that leaves the list hands the focus on; Create with a name error goes to the name field and
 * makes nothing. Set KINETIC_NEWPROJECT_SHOTS=<folder> to also save the look page's screenshots
 * (2 and 30 templates, a focused card chosen and not, the name taken, at 1280x800 and 2259x1271).
 * Task 8 of the plan adds the end-to-end runs (create, open, Recent, the remembered folder).
 */
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  launchApp,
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
afterEach(async () => {
  await app?.quit();
  app = undefined;
});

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

async function start(size: [number, number] = [1280, 800], templates = 0): Promise<AppHarness> {
  app = await launchApp({ size });
  await app.waitFor("!!window.__kineticTest?.newProject", { label: "test hooks" });
  if (templates > 0) await app.ui(ADD_TEMPLATES(templates));
  await openDialog(app);
  return app;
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
    // a query that shows t1 to t5 (they share a first word) and nothing after
    await a.ui(`${DIALOG}.querySelector('[data-np-search] input').focus(), true`);
    await a.ui(SET_FIELD("[data-np-search] input", "e"));
    await a.waitFor(`${DIALOG}.querySelectorAll('[role=radio]').length >= 2`, { label: "shown" });
    const first = await a.ui(`${DIALOG}.querySelector('[role=radio]').dataset.id`);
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
    process.env.KINETIC_SLOW_IO = "150";
    let a: AppHarness;
    try {
      a = await start();
    } finally {
      delete process.env.KINETIC_SLOW_IO;
    }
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
