/**
 * A clipboard of the test app's own, for a developer's Mac, where the system's is the developer's
 * (app-driver.ts). Main's `clipboard` and every page's Copy, Cut and Paste (`webContents.copy()`
 * and the like, which the edit menus' roles run) use it. The ways to the system's clipboard that a
 * page has are refused with an error: `document.execCommand`, `navigator.clipboard` and the keys.
 */
import type { ClipboardItem, WebContents } from "electron";

type Page = Pick<WebContents, "executeJavaScript" | "insertText" | "delete" | "on">;

const REFUSED = "refused: it would use the developer's own clipboard (own-clipboard.ts)";

/** `onPage` calls back with every page's web contents as it is made. */
export function giveOwnClipboard(
  clipboard: object,
  onPage: (each: (page: Page) => void) => void,
): void {
  let text = "";
  /** A picture that was copied after the text, in its place. */
  let picture: ClipboardItem[] = [];
  const put = (t: string) => {
    text = t;
    picture = [];
  };
  const own: Record<string, unknown> = {
    writeText: async (t: string) => put(t),
    readText: async () => text,
    write: async (items: ClipboardItem[]) => {
      if (!items.every((i) => i.types.join() === "image/png"))
        throw new Error(`only image/png: anything else is ${REFUSED}`);
      put("");
      picture = items;
    },
    read: async () => picture,
    has: async (type: string) =>
      type === "text/plain" ? text !== "" : type === "image/png" && picture.length > 0,
    clear: () => put(""),
  };
  const refuse = (name: string) => () => {
    throw new Error(`${name} is ${REFUSED}`);
  };
  for (let o = clipboard; o && o !== Object.prototype; o = Object.getPrototypeOf(o))
    for (const [name, d] of Object.entries(Object.getOwnPropertyDescriptors(o)))
      if (name !== "constructor" && typeof d.value === "function")
        own[name] ??= refuse(`clipboard.${name}`);
  replace(clipboard, own);

  onPage((page) => {
    const run = (js: string) => page.executeJavaScript(js) as Promise<unknown>;
    const copy = async (cut: boolean) => {
      const got = (await run(`(${copyInPage.toString()})(${cut})`)) as {
        text: string;
        own: boolean;
      };
      if (got.text === "") return;
      put(got.text);
      if (cut && !got.own) page.delete();
    };
    const paste = async () => {
      if (text === "") return;
      const own = await run(`(${pasteInPage.toString()})(${JSON.stringify(text)})`);
      if (!own) await page.insertText(text);
    };
    replace(page, {
      copy: () => copy(false),
      cut: () => copy(true),
      paste,
      pasteAndMatchStyle: paste,
      copyImageAt: refuse("copyImageAt"),
      copyVideoFrameAt: refuse("copyVideoFrameAt"),
    });
    page.on("dom-ready", () => {
      run(`(${guardPage.toString()})(${JSON.stringify(REFUSED)})`).catch(() => {}); // a page gone
    });
  });
}

function replace(target: object, methods: Record<string, unknown>): void {
  Object.assign(target, methods);
  for (const [name, fn] of Object.entries(methods))
    if ((target as Record<string, unknown>)[name] !== fn)
      throw new Error(`the test clipboard isn't in place (${name})`);
}

// The functions below run in the page, sent as their text: no named function inside them, which
// the bundler could wrap in a helper the page doesn't have.

/** Copies or cuts as the browser does: the page's own handler first (the code editor's), else
    what is selected. `own`: a handler did it, so a cut has nothing left to delete. */
export function copyInPage(cut: boolean): { text: string; own: boolean } {
  const el = (document.activeElement ?? document.body) as HTMLElement;
  const clipboardData = new DataTransfer();
  const init = { clipboardData, bubbles: true, cancelable: true };
  if (!el.dispatchEvent(new ClipboardEvent(cut ? "cut" : "copy", init)))
    return { text: clipboardData.getData("text/plain"), own: true };
  const field = "selectionStart" in el ? (el as HTMLInputElement) : undefined;
  const kept = field
    ? field.type === "password" || (cut && field.readOnly)
    : cut && !el.isContentEditable;
  if (kept) return { text: "", own: false };
  const text = field
    ? field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0)
    : String(getSelection() ?? "");
  return { text, own: false };
}

/** Offers `text` to the page's own paste handler; true when it took it. */
export function pasteInPage(text: string): boolean {
  const clipboardData = new DataTransfer();
  clipboardData.setData("text/plain", text);
  return !(document.activeElement ?? document.body).dispatchEvent(
    new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
  );
}

/** Refuses the page's ways to the system's clipboard. */
export function guardPage(refused: string): void {
  const exec = document.execCommand;
  document.execCommand = (id: string, ...rest: [boolean?, string?]) => {
    if (/^(copy|cut|paste)/i.test(id)) throw new Error(`execCommand("${id}") is ${refused}`);
    return exec.call(document, id, ...rest);
  };
  if (navigator.clipboard)
    for (const name of ["read", "readText", "write", "writeText"])
      Object.defineProperty(navigator.clipboard, name, {
        value: () => Promise.reject(new Error(`navigator.clipboard.${name} is ${refused}`)),
      });
  // Chromium runs Ctrl+Insert, Shift+Insert and, in a field, Shift+Delete on a Mac too
  window.addEventListener(
    "keydown",
    (e) => {
      const el = e.composedPath()[0] as HTMLElement;
      const ours =
        ((e.ctrlKey || e.metaKey) && /^[cvx]$/i.test(e.key)) ||
        ((e.ctrlKey || e.shiftKey) && e.key === "Insert") ||
        /^(Copy|Cut|Paste)$/.test(e.key) ||
        (e.shiftKey && e.key === "Delete" && ("selectionStart" in el || el.isContentEditable));
      if (!ours) return;
      e.preventDefault();
      throw new Error(`The key ${e.key} is ${refused}: use editKey`);
    },
    true,
  );
}
