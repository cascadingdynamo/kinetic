/**
 * The test app's own clipboard on a developer's Mac (test/integration/own-clipboard.ts), with a
 * stand-in for the system's clipboard and for a page: nothing here reaches a real one.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { giveOwnClipboard, guardPage } from "../integration/own-clipboard.js";

/** The system's: any call is a failure of the test. */
class SystemClipboard {
  readText = vi.fn();
  writeText = vi.fn();
  has = vi.fn();
  read = vi.fn();
  write = vi.fn();
  /** One that Electron may have some day. */
  readMore() {
    throw new Error("the system's clipboard was read");
  }
}
class Data {
  private text = "";
  getData = () => this.text;
  setData = (_type: string, t: string) => {
    this.text = t;
  };
}
type Clip = { type: string; clipboardData: Data };
/** The focused field; `handler` is the page's own for copy, cut and paste (true: it did it). */
let field: { value: string; selectionStart: number; selectionEnd: number; type: string };
let handler: (e: Clip) => boolean;
let exec: ReturnType<typeof vi.fn>;
let keydown: (e: unknown) => void;

function setup() {
  const system = new SystemClipboard();
  const calls = [system.readText, system.writeText, system.has, system.read, system.write];
  const native = vi.fn();
  const page = {
    executeJavaScript: async (js: string) => new Function(`return ${js}`)(),
    insertText: vi.fn(async (_text: string) => {}),
    delete: vi.fn(),
    on: vi.fn(),
    copy: native,
    cut: native,
    paste: native,
    pasteAndMatchStyle: native,
    copyImageAt: native,
  };
  giveOwnClipboard(system, (each) => each(page as never));
  const untouched = () => {
    for (const f of [...calls, native]) expect(f).not.toHaveBeenCalled();
  };
  return { clipboard: system, page, untouched };
}

beforeEach(() => {
  field = { value: "one two", selectionStart: 4, selectionEnd: 7, type: "text" };
  handler = () => false;
  exec = vi.fn(() => true);
  const activeElement = Object.assign(field, { dispatchEvent: (e: Clip) => !handler(e) });
  vi.stubGlobal("document", { activeElement, execCommand: exec });
  vi.stubGlobal("DataTransfer", Data);
  vi.stubGlobal(
    "ClipboardEvent",
    class {
      clipboardData: Data;
      constructor(
        readonly type: string,
        init: { clipboardData: Data },
      ) {
        this.clipboardData = init.clipboardData;
      }
    },
  );
  vi.stubGlobal("window", {
    addEventListener: (_type: string, fn: typeof keydown) => {
      keydown = fn;
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

it("Copy, Cut and Paste in a field use the test's clipboard, never the system's", async () => {
  const { clipboard, page, untouched } = setup();
  expect(await clipboard.has("text/plain")).toBe(false);
  await page.paste();
  expect(page.insertText).not.toHaveBeenCalled();
  await page.copy();
  expect(await clipboard.readText()).toBe("two");
  expect(await clipboard.has("text/plain")).toBe(true);
  expect(page.delete).not.toHaveBeenCalled();
  field.selectionStart = 0;
  await page.cut();
  expect(await clipboard.readText()).toBe("one two");
  expect(page.delete).toHaveBeenCalledOnce();
  await clipboard.writeText('a "b"\n');
  await page.paste();
  expect(page.insertText).toHaveBeenCalledExactlyOnceWith('a "b"\n');
  untouched();
});

it("holds a picture or a text, as what was copied last, never in the system's", async () => {
  const { clipboard, untouched } = setup();
  const png = new Blob(["a picture"], { type: "image/png" });
  const item = { types: ["image/png"], getType: async () => png };
  await clipboard.writeText("before");
  await clipboard.write([item]);
  expect(await clipboard.read()).toEqual([item]);
  expect(await clipboard.has("image/png")).toBe(true);
  expect(await clipboard.has("text/plain")).toBe(false);
  expect(await clipboard.readText()).toBe("");
  await clipboard.writeText("after");
  expect(await clipboard.has("image/png")).toBe(false);
  expect(await clipboard.read()).toEqual([]);
  expect(await clipboard.readText()).toBe("after");
  await expect(clipboard.write([{ types: ["text/html"] }])).rejects.toThrow("image/png");
  untouched();
});

it("nothing selected, or a password, leaves the clipboard as it was", async () => {
  const { clipboard, page } = setup();
  await clipboard.writeText("before");
  field.type = "password";
  await page.copy();
  Object.assign(field, { type: "text", selectionStart: 7 });
  await page.cut();
  expect(await clipboard.readText()).toBe("before");
  expect(page.delete).not.toHaveBeenCalled();
});

it("the page's own handlers come first, as with the code editor's", async () => {
  const { clipboard, page } = setup();
  const pasted: string[] = [];
  handler = (e) => {
    if (e.type === "paste") pasted.push(e.clipboardData.getData());
    else e.clipboardData.setData("text/plain", "the whole document");
    return true;
  };
  await page.cut();
  expect(await clipboard.readText()).toBe("the whole document");
  await page.paste();
  expect(pasted).toEqual(["the whole document"]);
  expect(page.delete).not.toHaveBeenCalled();
  expect(page.insertText).not.toHaveBeenCalled();
});

it("refuses every other way to the system's clipboard", async () => {
  const { clipboard, page } = setup();
  expect(() => clipboard.readMore()).toThrow("clipboard.readMore is refused");
  expect(() => page.copyImageAt()).toThrow("copyImageAt is refused");
  expect(page.on).toHaveBeenCalledWith("dom-ready", expect.any(Function));

  const pageClipboard = { readText: vi.fn() } as unknown as Clipboard;
  vi.stubGlobal("navigator", { clipboard: pageClipboard });
  guardPage("refused");
  expect(() => document.execCommand("Copy")).toThrow("refused");
  expect(exec).not.toHaveBeenCalled();
  expect(document.execCommand("undo")).toBe(true);
  await expect(pageClipboard.readText()).rejects.toThrow("refused");
  await expect(pageClipboard.writeText("x")).rejects.toThrow("refused");
});

it.each([
  [{ key: "c", metaKey: true }, true],
  [{ key: "V", ctrlKey: true, shiftKey: true }, true],
  [{ key: "Insert", shiftKey: true }, true],
  [{ key: "Delete", shiftKey: true }, true],
  [{ key: "Delete", shiftKey: true, at: {} }, false], // the Timeline's ripple delete
  [{ key: "Delete" }, false],
  [{ key: "c" }, false],
  [{ key: "a", metaKey: true }, false],
])("the key %o is refused: %s", ({ at = field, ...e }: Record<string, unknown>, refused) => {
  vi.stubGlobal("navigator", {});
  guardPage("refused");
  const preventDefault = vi.fn();
  const send = () => keydown({ ...e, composedPath: () => [at], preventDefault });
  if (refused) expect(send).toThrow("refused");
  else send();
  expect(preventDefault).toHaveBeenCalledTimes(refused ? 1 : 0);
});
