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
    const told = { changes: [], saves: [] };
    const handle = create(host, {
      doc: ${JSON.stringify(doc)},
      language: "typescript",
      mode: ${JSON.stringify(mode)},
      label: "components/Title.ts",
      onChange: (d) => told.changes.push(d),
      onSave: (d) => told.saves.push(d),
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
    const doc = lines(200);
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
    // the paging keys scroll it (no caret to move)
    const scroller = `${HOST}.querySelector(".cm-scroller")`;
    press(app, "PageDown");
    await app.waitFor(`${scroller}.scrollTop > 0`);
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
    // mid-composition nothing is told (the gate's unit test shows the save waits too)
    expect(await told()).toEqual({ changes: [], saves: [] });
    await app.ime({ commit: "漢" });
    await app.waitFor("window.__cv.told.changes.length > 0");
    await app.waitFor("window.__cv.told.saves.length > 0", { timeoutMs: 5000 });
    const t = await told();
    expect(t.changes.at(-1)).toBe("a漢");
    expect([...t.changes, ...t.saves].filter((d) => d.includes("か"))).toEqual([]);
    expect(t.saves).toEqual(["a漢"]);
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
