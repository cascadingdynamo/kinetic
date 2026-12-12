/**
 * The shared code view in the real window (plan Task 25A): what unit tests can't show, since the
 * unit tests have no DOM. The view's own module loads on first use; a read view has no caret and
 * nothing to type into but its text selects and copies; an edit view tells its typing and saves
 * after a pause, never mid-composition (an IME through the DevTools protocol, #249); the app's
 * Ctrl+K still opens the palette from inside it, its Ctrl+Z is the editor's, and Chromium's own
 * undo can't reach it once the keyboard left; an outside text keeps the cursor and the scroll;
 * the line numbers never move the text; and it mounts into another document (a pop-out window's,
 * ADR 0016: an iframe here).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type AppHarness, launchApp, press, typeText } from "./app-harness.js";

let app: AppHarness;
beforeAll(async () => {
  app = await launchApp({ size: [1280, 800] });
});
afterAll(async () => {
  await app?.quit();
});

const lines = (n: number) =>
  Array.from({ length: n }, (_, i) => `const v${i + 1} = ${i + 1}; // line ${i + 1}`).join("\n");

/** Mounts a code view in a fixed box over the app (or into `frame`'s document); the page keeps
    its handle and what it told as `window.__cv`. */
async function mount(
  mode: "read" | "edit",
  doc: string,
  o: { frame?: boolean } = {},
): Promise<void> {
  await app.ui(`(async () => {
    window.__cv?.handle.destroy();
    document.getElementById("cv-host")?.remove();
    document.getElementById("cv-frame")?.remove();
    const create = await window.__kineticTest.loadCodeView();
    let doc = document;
    if (${o.frame === true}) {
      const f = document.createElement("iframe");
      f.id = "cv-frame";
      f.style.cssText = "position:fixed;left:40px;top:40px;width:720px;height:420px;z-index:5000;border:0";
      document.body.append(f);
      doc = f.contentDocument;
    }
    const host = doc.createElement("div");
    host.id = "cv-host";
    host.style.cssText = "position:fixed;left:40px;top:40px;width:720px;height:420px;z-index:5000";
    doc.body.append(host);
    const told = { changes: [], saves: [], held: [] };
    const compositions = [];
    window.__compositions = compositions;
    window.__typing = [];
    const handle = create(host, {
      onTypingLines: (ranges, composing) => window.__typing.push({ ranges, composing }),
      onComposition: (open) => compositions.push([open, told.changes.at(-1) ?? null]),
      doc: ${JSON.stringify(doc)},
      language: "typescript",
      mode: ${JSON.stringify(mode)},
      label: "components/Title.ts",
      onChange: (d) => told.changes.push(d),
      onSave: (d) => told.saves.push(d),
      onOutsideHeld: (d) => told.held.push(d),
    });
    window.__cv = { handle, host, doc, ...told, told };
    return true;
  })()`);
  await app.settle();
}

const HOST = "window.__cv.host";
const text = async () => (await app.ui("window.__cv.handle.getDoc()")) as string;
const told = async () =>
  (await app.ui("JSON.parse(JSON.stringify(window.__cv.told))")) as {
    changes: string[];
    saves: string[];
    held: string[];
  };
/** Resolves once a page timer of `ms` set now has run: every timer due before it (the save
    pause's) has run too. */
const pastPageTimers = async (ms: number) => {
  await app.ui(`window.__past = false; setTimeout(() => { window.__past = true; }, ${ms}); true`);
  await app.waitFor("window.__past === true", { timeoutMs: 5000 });
};

describe("the shared code view", () => {
  it("loads as its own module, on first use", async () => {
    expect(await app.ui(`[...document.scripts].some((s) => s.src.endsWith("code-view.js"))`)).toBe(
      false,
    );
    await mount("read", lines(3));
    expect(await app.ui(`!!${HOST}.querySelector(".cm-editor")`)).toBe(true);
    expect(await app.errors()).toEqual([]);
  });

  it("read: no caret and nothing to type into, but the text selects and copies", async () => {
    // a long line first, wider than the view, to scroll sideways (CodeMirror sizes the width by
    // the lines it has drawn)
    const doc = `// ${"wide ".repeat(80)}\n${lines(200)}`;
    await mount("read", doc);
    expect(
      await app.ui(
        `${HOST}.querySelectorAll('[contenteditable="true"], input, textarea, [contenteditable=""]').length`,
      ),
    ).toBe(0);
    expect(await app.ui(`${HOST}.querySelectorAll(".cm-cursor").length`)).toBe(0);
    const content = `${HOST}.querySelector(".cm-content")`;
    expect(await app.ui(`${content}.getAttribute("aria-readonly")`)).toBe("true");
    expect(await app.axNode("#cv-host .cm-content")).toMatchObject({
      ignored: false,
      name: "components/Title.ts",
    });
    // the keyboard reaches it; typing changes nothing; Ctrl+A and Ctrl+C copy the whole text
    await app.ui(`${content}.focus(); true`);
    typeText(app, "xyz");
    press(app, "a", ["control"]);
    press(app, "c", ["control"]);
    await app.settle();
    expect(await text()).toBe(doc);
    expect(await app.clipboardText()).toBe(doc);
    // the paging keys, End and Home scroll it (no caret to move), never the Preview's frames
    const scroller = `${HOST}.querySelector(".cm-scroller")`;
    const frame = async () =>
      (await app.ui("window.__kineticPreview.store.getState().frame")) as number;
    const before = await frame();
    press(app, "PageDown");
    await app.waitFor(`${scroller}.scrollTop > 0`);
    press(app, "End");
    await app.waitFor(
      `${scroller}.scrollTop >= ${scroller}.scrollHeight - ${scroller}.clientHeight - 1`,
    );
    press(app, "Home");
    await app.waitFor(`${scroller}.scrollTop === 0`);
    // (Electron's key names: Right and Left are the arrows)
    press(app, "Right");
    await app.waitFor(`${scroller}.scrollLeft > 0`);
    press(app, "Left");
    await app.waitFor(`${scroller}.scrollLeft === 0`);
    expect(await frame()).toBe(before);
  });

  it("edit: tells each change, saves after a pause, and its Ctrl+Z is its own", async () => {
    await mount("edit", "abc");
    await app.ui("window.__cv.handle.focus(); true");
    press(app, "End", ["control"]);
    typeText(app, "de");
    await app.settle();
    expect(await text()).toBe("abcde");
    expect((await told()).changes).toEqual(["abcd", "abcde"]);
    await app.waitFor("window.__cv.told.saves.length === 1", { timeoutMs: 5000 });
    expect((await told()).saves).toEqual(["abcde"]);
    press(app, "z", ["control"]);
    await app.settle();
    expect(await text()).toBe("abc");
  });

  it("edit: the app's Ctrl+K still opens the palette from inside it", async () => {
    await mount("edit", "abc");
    await app.ui("window.__cv.handle.focus(); true");
    press(app, "k", ["control"]);
    await app.waitFor("!!document.querySelector('[data-palette]')");
    press(app, "Escape");
    await app.waitFor("!document.querySelector('[data-palette]')");
    expect(await text()).toBe("abc");
  });

  it("edit: Chromium's own undo can't reach it once the keyboard left (empty app history)", async () => {
    await mount("edit", "abc");
    await app.ui("window.__cv.handle.focus(); true");
    press(app, "End", ["control"]);
    typeText(app, "xy");
    await app.settle();
    await app.ui("document.activeElement.blur(); true");
    press(app, "z", ["control"]);
    press(app, "y", ["control"]);
    await app.settle();
    expect(await text()).toBe("abcxy");
  });

  it("edit: a composition is told only when it ends, and never saved half-way (#249)", async () => {
    await mount("edit", "a");
    await app.ui("window.__cv.handle.focus(); true");
    press(app, "End", ["control"]);
    await app.settle();
    await app.ime({ compose: "か" });
    await app.ime({ compose: "かん" });
    await app.settle();
    expect(await text()).toBe("aかん");
    expect(await app.ui("window.__typing.at(-1)")).toEqual({
      ranges: [{ from: 1, to: 1 }],
      composing: true,
    });
    // mid-composition nothing is told, and past the save pause still nothing is saved
    await pastPageTimers(800);
    expect(await told()).toEqual({ changes: [], saves: [], held: [] });
    await app.ime({ commit: "漢" });
    await app.waitFor("window.__cv.told.changes.length > 0");
    await app.waitFor("window.__cv.told.saves.length > 0", { timeoutMs: 5000 });
    const t = await told();
    expect(t.changes.at(-1)).toBe("a漢");
    expect([...t.changes, ...t.saves].filter((d) => d.includes("か"))).toEqual([]);
    expect(t.saves).toEqual(["a漢"]);
  });

  it("edit: an outside text that comes mid-composition never takes the composed text: the user's is told first, then it's handed back (25A review I2)", async () => {
    await mount("edit", "a");
    await app.ui("window.__cv.handle.focus(); true");
    press(app, "End", ["control"]);
    await app.settle();
    await app.ime({ compose: "か" });
    await app.settle();
    expect(await app.ui(`window.__cv.handle.setDoc("outside")`)).toBe("held");
    // Closing a background tab flushes this view but leaves its composition open.
    await app.ui("window.__cv.handle.flush(); true");
    expect(await app.ui("window.__compositions")).toEqual([[true, null]]);
    expect(await told()).toEqual({ changes: [], saves: [], held: [] });
    await app.ime({ commit: "漢" });
    await app.waitFor("window.__cv.told.held.length > 0");
    const t = await told();
    expect(t.changes.at(-1)).toBe("a漢");
    expect(t.held).toEqual(["outside"]);
    expect(await app.ui("window.__compositions")).toEqual([
      [true, null],
      [false, "a漢"],
    ]);
    expect(await text()).toBe("a漢");
  });

  it("edit: closing the view mid-composition still hands back the outside text it held (25A re-review R3)", async () => {
    await mount("edit", "a");
    await app.ui("window.__cv.handle.focus(); true");
    press(app, "End", ["control"]);
    await app.settle();
    await app.ime({ compose: "か" });
    await app.settle();
    expect(await app.ui(`window.__cv.handle.setDoc("outside")`)).toBe("held");
    await app.ui("window.__cv.handle.destroy(); true");
    const t = await told();
    expect(t.held).toEqual(["outside"]);
    expect(t.saves.at(-1)).toBe("aか");
  });

  it("edit: closing the view saves the typing it hadn't saved yet (25A review I5)", async () => {
    await mount("edit", "abc");
    await app.ui("window.__cv.handle.focus(); true");
    press(app, "End", ["control"]);
    typeText(app, "x");
    await app.settle();
    await app.ui("window.__cv.handle.destroy(); true");
    expect((await told()).saves).toEqual(["abcx"]);
  });

  it("edit: a CRLF file stays CRLF: typing and saving give CRLF back, and an outside CRLF text keeps the scroll (25A review I1)", async () => {
    const doc = `${lines(500).split("\n").join("\r\n")}\r\n`;
    await mount("edit", doc);
    await app.ui("window.__cv.handle.focus(); true");
    press(app, "End", ["control"]);
    typeText(app, "z");
    await app.settle();
    expect(await text()).toBe(`${doc}z`);
    expect((await told()).changes.at(-1)).toBe(`${doc}z`);
    await app.ui("window.__cv.handle.flush(); true");
    expect((await told()).saves.at(-1)).toBe(`${doc}z`);
    const scroller = `${HOST}.querySelector(".cm-scroller")`;
    await app.ui(`${scroller}.scrollTop = 4000; true`);
    await app.settle();
    const top = await app.ui(`${scroller}.scrollTop`);
    const next = `${doc.replace("line 499", "line 499!")}z`;
    await app.ui(`window.__cv.handle.setDoc(${JSON.stringify(next)}); true`);
    await app.settle();
    expect(await app.ui(`${scroller}.scrollTop`)).toBe(top);
    expect(await text()).toBe(next);
    expect(await app.ui("window.__cv.handle.getDoc().includes('\\r\\n')")).toBe(true);
  });

  it("an overlapping outside save is one isolated editor Undo, even during rapid typing", async () => {
    await mount("edit", "base");
    await app.ui("window.__cv.handle.focus(); true");
    press(app, "End", ["control"]);
    typeText(app, "X");
    await app.waitFor("window.__cv.handle.getDoc() === 'baseX'");
    await app.ui("window.__cv.handle.setDoc('outside', true)");
    expect(await text()).toBe("outside");
    press(app, "z", ["control"]);
    await app.waitFor("window.__cv.handle.getDoc() === 'baseX'");
    expect((await told()).changes.at(-1)).toBe("baseX");
    press(app, "z", ["control"]);
    await app.settle();
    expect(await text()).toBe("base");
  });

  it("setDoc keeps the cursor and the scroll, and isn't the editor's own undo", async () => {
    const doc = lines(500);
    await mount("edit", doc);
    await app.ui("window.__cv.handle.focus(); true");
    press(app, "End", ["control"]);
    await app.settle();
    const scroller = `${HOST}.querySelector(".cm-scroller")`;
    await app.ui(`${scroller}.scrollTop = 4000; true`);
    await app.settle();
    const topLine = `(() => {
      const s = ${scroller}.getBoundingClientRect();
      const el = document.elementFromPoint(s.left + 80, s.top + 4);
      return el?.closest(".cm-line")?.textContent ?? null;
    })()`;
    const before = await app.ui(topLine);
    expect(before).toMatch(/line \d+/);
    // an outside change above the view and one below it
    const next = `// header\n${doc.replace("line 499", "line 499!")}`;
    await app.ui(`window.__cv.handle.setDoc(${JSON.stringify(next)}); true`);
    await app.settle();
    expect(await app.ui(topLine)).toBe(before);
    typeText(app, "Z");
    await app.settle();
    expect(await text()).toBe(`${next}Z`);
    // the editor's undo takes back the typing only
    press(app, "z", ["control"]);
    press(app, "z", ["control"]);
    await app.settle();
    expect(await text()).toBe(next);
  });

  it.each(["read", "edit"] as const)(
    "%s: groups errors without moving code or focus",
    async (mode) => {
      await mount(mode, lines(3));
      const marks = `[...${HOST}.querySelectorAll(".cm-lineNumbers .cm-codeError")].map(m => [m.textContent, m.title])`;
      const left = `${HOST}.querySelector(".cm-content").getBoundingClientRect().left`;
      const before = await app.ui(left);
      await app.ui(`window.__cv.handle.focus(); window.__cv.handle.setErrors([
      { line: 3, message: "last" }, { line: 2, message: "first" },
      { line: 2, message: "second" }, { line: 0, message: "zero" },
      { line: 4, message: "past" }, { line: 1.5, message: "fraction" }
    ]); true`);
      await app.settle();
      expect(await app.ui(marks)).toEqual([
        ["2", "first\nsecond"],
        ["3", "last"],
      ]);
      expect(await app.ui(left)).toBe(before);
      expect(await app.ui(`document.activeElement === ${HOST}.querySelector(".cm-content")`)).toBe(
        true,
      );
      await app.ui("window.__cv.handle.setDoc('updated'); true");
      expect(await app.ui(marks)).toEqual([]);
      await app.ui(`window.__cv.handle.setErrors([{ line: 1, message: "old" }]);
      window.__cv.handle.open({ label: "new", doc: "updated", language: "javascript" }); true`);
      expect(await app.ui(marks)).toEqual([]);
      expect(await app.ui("window.__typing")).toEqual([]);
    },
  );

  it("edit: reports inclusive changed lines, drops stale errors and leaves Undo alone", async () => {
    await mount("edit", "a\nb");
    await app.ui("window.__cv.handle.focus(); true");
    press(app, "End", ["control"]);
    await app.settle();
    await app.ui(`(() => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", "c\\nd\\ne");
      return ${HOST}.querySelector(".cm-content").dispatchEvent(
        new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
    })()`);
    expect(await text()).toBe("a\nbc\nd\ne");
    expect(await app.ui("window.__typing")).toEqual([
      { ranges: [{ from: 2, to: 4 }], composing: false },
    ]);
    await app.ui("window.__cv.handle.setErrors([{ line: 3, message: 'old' }]); true");
    expect(await app.ui(`!!${HOST}.querySelector(".cm-codeError")`)).toBe(true);
    press(app, "z", ["control"]);
    await app.settle();
    expect(await text()).toBe("a\nb");
    expect(await app.ui(`!!${HOST}.querySelector(".cm-codeError")`)).toBe(false);
  });

  it("the line numbers never move the text as the file grows (9, 10, 99, 100, 999, 1000 lines)", async () => {
    await mount("read", lines(9));
    const left = `${HOST}.querySelector(".cm-content").getBoundingClientRect().left`;
    const at: number[] = [];
    for (const n of [9, 10, 99, 100, 999, 1000]) {
      await app.ui(`window.__cv.handle.setDoc(${JSON.stringify(lines(n))}); true`);
      await app.settle();
      at.push((await app.ui(left)) as number);
    }
    expect(at).toEqual(at.map(() => at[0]));
  });

  it("mounts into another document (a pop-out window's) and types there", async () => {
    await mount("edit", "abc", { frame: true });
    expect(
      await app.ui(
        `window.__cv.host.ownerDocument === document.getElementById("cv-frame").contentDocument`,
      ),
    ).toBe(true);
    // its styles went into that document, not only the page's
    expect(await app.ui(`getComputedStyle(${HOST}.querySelector(".cm-gutters")).display`)).not.toBe(
      "",
    );
    expect(
      await app.ui(
        `[...document.getElementById("cv-frame").contentDocument.querySelectorAll("style")].length > 0`,
      ),
    ).toBe(true);
    // the keyboard is in the frame now: the harness's input barrier (a key the page's own
    // window sees) can't pass through it, so the typing comes as an input method's text
    await app.ui("window.__cv.handle.focus(); true");
    expect(
      await app.ui(
        `document.getElementById("cv-frame").contentDocument.activeElement === ${HOST}.querySelector(".cm-content")`,
      ),
    ).toBe(true);
    await app.ime({ commit: "d" });
    await app.waitFor(`window.__cv.handle.getDoc() === "dabc"`);
    expect((await told()).changes).toEqual(["dabc"]);
    await app.ui(
      "window.__cv.handle.destroy(); document.getElementById('cv-frame').remove(); window.focus(); true",
    );
    expect(await app.errors()).toEqual([]);
  });
});
